// Ranking: abas (XP, artilharia, assistências, goleiros), filtro de período, pódio e destaque do usuário.
import {$, h, icon, api, mountShell, avatar, levelBadge, stateView, errorView, skeleton, makeTabs, getMe, button,
  reducedMotion} from './ui.js';
import {rankByXp, compareXp} from './metrics.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const TABS = {
  xp: {
    rows: d => rankByXp(d.players),
    sort: compareXp,
    value: p => [p.xp, 'XP'],
    detail: p => `${plural(p.games, 'jogo')} · ${plural(p.wins, 'vitória')}`
  },
  goals: {
    rows: d => d.players.filter(p => p.goals > 0),
    sort: (a, b) => b.goals - a.goals || a.nickname.localeCompare(b.nickname),
    value: p => [p.goals, p.goals === 1 ? 'gol' : 'gols'],
    detail: p => `${plural(p.games, 'jogo')} · ${(p.goals / p.games).toFixed(2)} por jogo`
  },
  assists: {
    rows: d => d.players.filter(p => p.assists > 0),
    sort: (a, b) => b.assists - a.assists || a.nickname.localeCompare(b.nickname),
    value: p => [p.assists, 'assist.'],
    detail: p => `${plural(p.games, 'jogo')} · ${plural(p.goals, 'gol')}`
  },
  keepers: {
    rows: d => d.players.filter(p => p.keeper_games >= d.minimum_keeper_games),
    sort: (a, b) => a.average - b.average || b.clean - a.clean,
    value: p => [p.average.toFixed(2), 'sofr./jogo'],
    detail: p => `${p.clean} sem sofrer gols · ${plural(p.keeper_games, 'jogo')} no gol`,
    empty: d => `Goleiros precisam de pelo menos ${d.minimum_keeper_games} jogos no período.`
  }
};
const state = {period: 'all', tab: location.hash.slice(1) in TABS ? location.hash.slice(1) : 'xp', data: null};
const ME_TARGET = 'me-row'; // alvo do atalho "Sua posição", no pódio ou na lista
let request = 0, lastShown = null;

mountShell();

function podiumSpot(p, place, tab, me) {
  const [value, unit] = TABS[tab].value(p);
  return h('a', {class: `podium-spot${p.id === me ? ' is-me' : ''}`, dataset: {place: String(place)}, href: `/profile.html?id=${p.id}`,
    id: p.id === me ? ME_TARGET : null,
    'aria-label': `${place}º lugar: ${p.nickname}, ${value} ${unit}`},
    place === 1 ? icon('crown') : null,
    avatar(p),
    h('span', {class: 'podium-name', text: p.nickname}),
    p.id === me ? h('span', {class: 'badge badge-accent', text: 'Você'}) : null,
    h('span', {class: 'podium-value'}, String(value), h('small', {class: 'muted', text: ' ' + unit})),
    h('div', {class: 'podium-block', 'aria-hidden': 'true', text: String(place)}));
}

function rankRow(p, position, tab, me) {
  const [value, unit] = TABS[tab].value(p);
  return h('li', {},
    h('a', {class: `row${p.id === me ? ' is-me' : ''}`, href: `/profile.html?id=${p.id}`, id: p.id === me ? ME_TARGET : null},
      h('span', {class: 'rank-pos', text: String(position)}),
      avatar(p, 'sm'),
      h('div', {class: 'row-main'},
        h('span', {class: 'row-title'}, p.nickname, p.id === me ? h('span', {class: 'badge badge-accent', text: 'Você'}) : null),
        h('span', {class: 'row-sub', text: TABS[tab].detail(p)})),
      tab === 'xp' ? levelBadge(p.level) : null,
      h('div', {class: 'row-value'}, String(value), h('small', {text: unit}))));
}

function meChip(rows, me) {
  const index = rows.findIndex(p => p.id === me);
  if (index < 0) return null;
  return h('a', {class: 'chip me-chip', href: '#' + ME_TARGET, onclick: e => {
    e.preventDefault();
    const target = $(ME_TARGET);
    target?.scrollIntoView({block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth'});
    target?.focus({preventScroll: true});
  }}, icon('user-check'), `Sua posição: ${index + 1}º`);
}

/** Desenha pódio e lista da aba e do período escolhidos. */
function render() {
  const panel = $('panel'), tab = state.tab, config = TABS[tab], me = getMe();
  panel.setAttribute('aria-labelledby', 'tab-' + tab);
  const rows = config.rows(state.data).sort(config.sort);
  if (!rows.length) {
    panel.replaceChildren(stateView({iconName: 'trophy', title: 'Ninguém classificado ainda',
      text: config.empty?.(state.data) || 'Jogue e encerre partidas neste período para aparecer aqui.',
      action: state.period !== 'all' ? button('Ver ranking geral', () => setPeriod('all'), {variant: 'btn-ghost'}) : null}));
    return;
  }
  const podium = rows.slice(0, 3);
  const order = [podium[1], podium[0], podium[2]];
  panel.replaceChildren(
    state.data.provisional ? h('p', {class: 'field-hint', text: 'Inclui partida encerrada por tempo que ainda não foi confirmada na quadra.'}) : '',
    meChip(rows, me) || '',
    h('div', {class: 'card podium-card'},
      h('div', {class: 'podium'}, order.map(p => p ? podiumSpot(p, rows.indexOf(p) + 1, tab, me) : h('span')))),
    rows.length > 3 ? h('ol', {class: 'list', start: 4}, rows.slice(3).map((p, i) => rankRow(p, i + 4, tab, me))) : '');
  animateIfChanged(panel);
}

/** Anima a troca só quando a aba ou os dados mudam, sem ler layout (Web Animations API). */
function animateIfChanged(panel) {
  const changed = lastShown?.data !== state.data || lastShown?.tab !== state.tab;
  lastShown = {data: state.data, tab: state.tab};
  if (!changed || reducedMotion() || !panel.animate) return;
  panel.animate([{opacity: 0, transform: 'translateY(4px)'}, {opacity: 1, transform: 'none'}], {duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)'});
}

/** Busca o ranking do período escolhido. */
async function load() {
  const token = ++request, panel = $('panel');
  panel.setAttribute('aria-busy', 'true');
  panel.replaceChildren(h('div', {class: 'skeleton skeleton-card'}), skeleton(5));
  try {
    const data = await api('rankings?period=' + encodeURIComponent(state.period));
    if (token !== request) return;
    state.data = data;
    render();
  } catch (e) {
    if (token === request) panel.replaceChildren(errorView(e.message, load));
  } finally {
    if (token === request) panel.removeAttribute('aria-busy');
  }
}

function setPeriod(period) {
  state.period = period;
  for (const b of document.querySelectorAll('[data-period]')) b.setAttribute('aria-pressed', String(b.dataset.period === period));
  load();
}

for (const b of document.querySelectorAll('[data-period]')) b.addEventListener('click', () => setPeriod(b.dataset.period));

const selectTab = makeTabs(document.querySelector('[role="tablist"]'), tab => {
  state.tab = tab;
  history.replaceState(null, '', '#' + tab);
  if (state.data) render();
});
selectTab($('tab-' + state.tab));
load();
