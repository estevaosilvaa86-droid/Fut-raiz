// Histórico público: noites com o resultado de cada partida, data e artilheiros.
import {$, h, icon, api, mountShell, stateView, errorView, skeleton, fmtDate} from './ui.js';

const STATUS_LABEL = {ready: 'Preparando', running: 'Em andamento', paused: 'Pausada'};

mountShell();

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

function gameCard(match, index, night) {
  const team = id => night.teams.find(t => t.id === id);
  const [a, b] = match.teams;
  const sa = match.events.filter(e => e.team === a).length, sb = match.events.filter(e => e.team === b).length;
  const finished = match.status === 'finished';
  const side = (id, own, other, cls) => h('div', {class: cls},
    h('b', {class: finished && own > other ? 'winner' : null, text: team(id).name}));
  return h('li', {class: 'game'},
    h('div', {class: 'scorers'}, h('span', {text: `Jogo ${index + 1}`}),
      finished ? null : h('span', {class: 'badge badge-live', text: STATUS_LABEL[match.status] || match.status})),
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
        : h('p', {class: 'muted', text: 'Nenhuma partida disputada nesta noite.'})));
}

async function load() {
  const root = $('nights');
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(skeleton(4, 'card'));
  try {
    const nights = await api('nights');
    const matches = nights.reduce((n, night) => n + night.matches.length, 0);
    $('summary').textContent = nights.length ? `${nights.length} noites · ${matches} partidas` : '';
    root.replaceChildren(...(nights.length
      ? nights.map((night, i) => nightCard(night, i === 0))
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
