// Perfil do jogador: nível e progresso de XP, estatísticas, conquistas, forma recente e histórico de partidas.
import {$, h, icon, api, mountShell, avatar, levelBadge, positionBadge, errorView, stateView,
  skeleton, fmtDate, getMe, setMe, toast, animateNumber, button} from './ui.js';
import {levelProgress} from './metrics.js';

const PAGE = 10;
let shown = PAGE;

mountShell();

function hero(p) {
  const progress = levelProgress(p.xp);
  const me = getMe() === p.id;
  const meButton = button(me ? 'Este sou eu' : 'Marcar como "sou eu"', () => {
    setMe(me ? null : p.id);
    toast(me ? 'Destaque removido' : 'Você será destacado no ranking');
    render(p);
  }, {variant: me ? 'btn-primary' : 'btn-ghost', iconName: 'user-check'});
  meButton.setAttribute('aria-pressed', String(me));
  return h('section', {class: `card profile-hero level-${progress.current.key}`},
    h('div', {class: 'profile-id'},
      avatar(p),
      h('div', {class: 'row-main'},
        h('h1', {text: p.nickname}),
        p.name && p.name !== p.nickname ? h('p', {class: 'muted', text: p.name}) : null,
        h('div', {class: 'player-meta'}, positionBadge(p.position), levelBadge(p.level),
          p.active ? null : h('span', {class: 'badge badge-loss', text: 'Inativo'}),
          p.rank ? h('span', {class: 'badge badge-accent'}, icon('trophy'), `${p.rank}º no geral`) : null)),
      h('img', {class: 'profile-emblem', src: `/assets/ranks/${progress.current.key}.svg`, alt: '', width: 72, height: 72, decoding: 'async'})),
    h('div', {class: 'level-track'},
      h('div', {class: 'level-track-head'},
        h('span', {}, h('strong', {class: 'xp-count', text: '0'}), ' XP'),
        h('span', {class: 'muted', text: progress.next ? `Faltam ${progress.remaining} XP para ${progress.next.name}` : 'Nível máximo alcançado'})),
      h('div', {class: 'progress', role: 'progressbar', 'aria-label': 'Progresso até o próximo nível',
        'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(progress.pct)},
        h('i', {style: {'--value': progress.pct + '%'}}))),
    h('div', {class: 'profile-actions'}, meButton));
}

function stats(p) {
  const items = [['Gols', p.goals], ['Assistências', p.assists], ['Partidas', p.games], ['Vitórias', p.wins],
    ['Empates', p.draws], ['Derrotas', p.losses], ['Aproveitamento', p.win_rate.toFixed(0) + '%'], ['XP total', p.xp]];
  if (p.mvp) items.push(['Melhor da noite', p.mvp]);
  if (p.yellow || p.red) items.push(['Cartões amarelos', p.yellow], ['Cartões vermelhos', p.red]);
  if (p.keeper_games > 0 || p.position === 'goleiro') {
    items.push(['Gols sofridos', p.conceded], ['Média sofrida', p.average === null ? '—' : p.average.toFixed(2)], ['Sem sofrer gols', p.clean]);
  }
  return h('section', {'aria-labelledby': 'statsTitle'},
    h('h2', {id: 'statsTitle', class: 'sr-only', text: 'Estatísticas'}),
    h('div', {class: 'stats'}, items.map(([label, value]) =>
      h('div', {class: 'stat'}, h('strong', {class: typeof value === 'number' ? 'count' : null, dataset: {value: String(value)}, text: typeof value === 'number' ? '0' : value}), h('span', {text: label})))));
}

/** Medalhas: conquistadas primeiro e em destaque; as que faltam aparecem apagadas, com o progresso. */
function medals(p) {
  const list = [...p.achievements].sort((a, b) => b.earned - a.earned);
  const earned = list.filter(a => a.earned).length;
  return h('section', {class: 'card', 'aria-labelledby': 'medalsTitle'},
    h('div', {class: 'card-head'}, h('h2', {id: 'medalsTitle', text: 'Conquistas'}),
      h('span', {class: 'badge', text: `${earned} de ${list.length}`})),
    h('ul', {class: 'achievements'}, list.map(a => h('li', {class: `achievement${a.earned ? ' is-earned' : ''}`},
      icon(a.earned ? 'crown' : 'lock'),
      h('div', {class: 'row-main'},
        h('span', {class: 'row-title', text: a.name}),
        h('span', {class: 'row-sub', text: a.earned ? a.description : `${a.description} · ${a.progress}/${a.goal}`}))))));
}

function formStrip(history) {
  const last = history.slice(0, 5);
  if (!last.length) return null;
  return h('div', {class: 'form-strip', 'aria-label': 'Últimos resultados: ' + last.map(m => m.result).join(', ')},
    last.map(m => h('span', {class: 'result-dot', dataset: {r: m.result}, 'aria-hidden': 'true', text: m.result[0]})));
}

function matchRow(m) {
  return h('li', {class: 'row'},
    h('span', {class: 'result-dot', dataset: {r: m.result}, title: m.result, text: m.result[0]}),
    h('div', {class: 'row-main'},
      h('span', {class: 'row-title'}, `${m.team} `, h('span', {class: 'match-score', text: `${m.gf} × ${m.ga}`}), ` ${m.opponent}`),
      h('span', {class: 'row-sub', text: `${fmtDate(m.date)} · Jogo ${m.match} · ${m.goals} ${m.goals === 1 ? 'gol' : 'gols'} · ${m.assists} assist.`})),
    h('span', {class: 'xp-gain', text: `+${m.xp} XP`}));
}

function historySection(p) {
  const list = h('ol', {class: 'list match-list'}, p.history.slice(0, shown).map(matchRow));
  const more = p.history.length > shown
    ? button(`Mostrar mais (${p.history.length - shown})`, () => { shown += PAGE; render(p); }, {variant: 'btn-ghost btn-block'})
    : null;
  return h('section', {class: 'card', 'aria-labelledby': 'historyTitle'},
    h('div', {class: 'card-head'}, h('h2', {id: 'historyTitle', text: 'Histórico de partidas'}), formStrip(p.history)),
    p.history.length
      ? [list, more]
      : stateView({iconName: 'calendar', title: 'Nenhuma partida encerrada', text: 'As partidas aparecem aqui assim que forem encerradas.',
        action: h('a', {class: 'btn btn-ghost', href: '/live.html'}, 'Ir para a quadra')}));
}

/** Desenha o perfil: destaque, estatísticas, forma recente e histórico. */
function render(p) {
  document.title = `Fut Raiz | ${p.nickname}`;
  const root = $('profile');
  root.replaceChildren(h('div', {class: 'profile-layout'},
    h('div', {class: 'stack'}, hero(p), stats(p), medals(p)),
    historySection(p)));
  animateNumber(root.querySelector('.xp-count'), p.xp, 500);
  for (const node of root.querySelectorAll('.count')) animateNumber(node, Number(node.dataset.value));
}

/** Carrega o perfil do jogador indicado na URL (?id=). */
async function load() {
  const root = $('profile');
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(h('div', {class: 'skeleton skeleton-card'}), skeleton(4));
  try {
    const id = new URLSearchParams(location.search).get('id');
    if (!/^\d+$/.test(id || '')) throw Object.assign(Error('Jogador inválido'), {status: 404});
    render(await api(`players/${id}/profile`));
  } catch (e) {
    root.replaceChildren(e.status === 404
      ? stateView({type: 'error', title: 'Jogador não encontrado', text: 'Confira o link ou volte para a lista.',
        action: h('a', {class: 'btn btn-primary', href: '/players.html'}, 'Ver jogadores')})
      : errorView(e.message, load));
  } finally {
    root.removeAttribute('aria-busy');
  }
}

load();
