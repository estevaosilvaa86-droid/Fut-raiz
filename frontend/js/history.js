// Histórico público: noites com o resultado de cada partida, data e artilheiros.
import {$, h, icon, api, button, toast, mountShell, stateView, errorView, skeleton, fmtDate, voteButtons} from './ui.js';
import {shareNight} from './share-card.js';

const STATUS_LABEL = {ready: 'Preparando', running: 'Em andamento', paused: 'Pausada'};
const PAGE = 10;
let loaded = [];

mountShell();

/** Lista de autores dos gols e cartões de uma partida. */
function scorers(match, night) {
  const name = id => night.players.find(p => p.id === id)?.name || 'Jogador';
  const goals = new Map();
  for (const e of match.events) {
    const key = e.own ? `${name(e.author)} (contra)` : name(e.author);
    goals.set(key, (goals.get(key) || 0) + 1);
  }
  const cards = (match.cards || []).map(c => h('span', {},
    h('span', {class: `card-chip card-${c.color}`, 'aria-label': c.color === 'red' ? 'Vermelho' : 'Amarelo'}), name(c.player)));
  if (!goals.size && !cards.length) return null;
  return h('div', {class: 'scorers', 'aria-label': 'Gols e cartões'},
    [...goals].map(([who, n]) => h('span', {}, icon('ball'), n > 1 ? `${who} ×${n}` : who)), cards);
}

/** Cartão de uma partida: times, placar, vencedor e lances. */
function gameCard(match, index, night) {
  const team = id => night.teams.find(t => t.id === id);
  const [a, b] = match.teams;
  const sa = match.events.filter(e => e.team === a).length, sb = match.events.filter(e => e.team === b).length;
  const finished = match.status === 'finished';
  const side = (id, own, other, cls) => h('div', {class: cls},
    h('b', {class: finished && own > other ? 'winner' : null, text: team(id).name}));
  return h('li', {class: 'game'},
    h('div', {class: 'scorers'}, h('span', {text: `Jogo ${index + 1}`}),
      finished ? null : h('span', {class: 'badge badge-live', text: STATUS_LABEL[match.status] || match.status}),
      match.provisional ? h('span', {class: 'badge', text: 'Provisório'}) : null),
    h('div', {class: 'game-line', 'aria-label': `${team(a).name} ${sa} a ${sb} ${team(b).name}`},
      side(a, sa, sb, 'team-a'),
      h('span', {class: 'game-score', 'aria-hidden': 'true', text: `${sa} × ${sb}`}),
      side(b, sb, sa, 'team-b')),
    scorers(match, night));
}

function topScorer(night) {
  const count = new Map();
  for (const m of night.matches) for (const e of m.events) if (!e.own) count.set(e.author, (count.get(e.author) || 0) + 1);
  if (!count.size) return null;
  const max = Math.max(...count.values());
  const names = [...count].filter(([, n]) => n === max).map(([id]) => night.players.find(p => p.id === id)?.name || 'Jogador');
  return `Artilharia: ${names.join(', ')} (${max})`;
}

/** Compartilha o card de imagem e o texto da noite; disponível para qualquer noite já salva. */
function shareButton(night) {
  if (!night.matches.some(m => m.status === 'finished')) return null;
  return button('Compartilhar', () => shareNight(night).catch(() => toast('Não foi possível gerar a imagem', 'error')), {variant: 'btn-ghost btn-block', iconName: 'share'});
}

/** Melhor da noite: vencedor quando encerrada, botões de votar enquanto aberta. */
function mvpBlock(night) {
  const mvp = night.mvp;
  if (!mvp) return null;
  if (mvp.open) return voteButtons(night.id);
  if (!mvp.winners.length) return null;
  const names = mvp.winners.map(id => night.players.find(p => p.id === id)?.name || 'Jogador').join(', ');
  return h('p', {class: 'scorers'}, h('span', {}, icon('crown'), `Melhor da noite: ${names}`));
}

/** Bloco expansível de uma noite, com as partidas e o botão Compartilhar. */
function nightCard(night, open) {
  const games = night.matches;
  const top = topScorer(night);
  return h('details', {class: 'card night', open},
    h('summary', {},
      icon('calendar', 'night-icon'),
      h('div', {class: 'row-main'},
        h('span', {class: 'row-title', text: fmtDate(night.date, {weekday: 'short', day: '2-digit', month: 'short', year: 'numeric'})}),
        h('span', {class: 'row-sub', text: `${games.length} ${games.length === 1 ? 'partida' : 'partidas'} · ${night.teams.length} times${top ? ' · ' + top : ''}`})),
      night.closed ? null : h('span', {class: 'badge badge-live'}, h('span', {class: 'live-dot'}), 'Aberta'),
      icon('chevron-right')),
    h('div', {class: 'night-body'},
      games.length
        ? h('ol', {class: 'list'}, games.map((m, i) => gameCard(m, i, night)))
        : h('p', {class: 'muted', text: 'Nenhuma partida disputada nesta noite.'}),
      mvpBlock(night),
      shareButton(night)));
}

/** Busca a próxima página de noites; devolve true se pode haver mais. */
async function fetchPage() {
  const before = loaded.at(-1)?.id;
  const page = await api(`nights?limit=${PAGE}` + (before ? `&before=${before}` : ''));
  loaded.push(...page);
  return page.length === PAGE;
}

function summaryText(more) {
  const matches = loaded.reduce((n, night) => n + night.matches.length, 0);
  return loaded.length ? `${loaded.length}${more ? '+' : ''} noites · ${matches} partidas` : '';
}

function moreButton() {
  const more = button('Carregar noites anteriores', async () => {
    more.disabled = true;
    try {
      const start = loaded.length;
      const hasMore = await fetchPage();
      more.before(...loaded.slice(start).map(night => nightCard(night, false)));
      $('summary').textContent = summaryText(hasMore);
      if (hasMore) more.disabled = false;
      else more.remove();
    } catch (e) {
      toast(e.message, 'error');
      more.disabled = false;
    }
  }, {variant: 'btn-ghost btn-block'});
  return more;
}

/** Carrega a primeira página de noites e desenha o histórico. */
async function load() {
  const root = $('nights');
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(skeleton(4, 'card'));
  try {
    loaded = [];
    const hasMore = await fetchPage();
    $('summary').textContent = summaryText(hasMore);
    root.replaceChildren(...(loaded.length
      ? [...loaded.map((night, i) => nightCard(night, i === 0)), hasMore ? moreButton() : '']
      : [stateView({iconName: 'history', title: 'Nenhuma noite registrada',
        text: 'Os resultados aparecem aqui depois da primeira noite de futsal.',
        action: h('a', {class: 'btn btn-primary', href: '/live.html'}, icon('live'), 'Ir para a quadra')})]));
  } catch (e) {
    root.replaceChildren(errorView(e.message, load));
  } finally {
    root.removeAttribute('aria-busy');
  }
}

load();
