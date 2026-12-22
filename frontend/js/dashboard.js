// Painel inicial: partida em andamento, fila de times, top 3 e atalhos.
import {$, h, icon, api, session, mountShell, markLive, avatar, levelBadge, stateView, errorView,
  skeleton, teamColor, fmtClock, getMe} from './ui.js';
import {rankByXp, secondsLeft} from './metrics.js';

const STATUS = {
  ready: {label: 'Preparando', cls: 'badge'},
  running: {label: 'Ao vivo', cls: 'badge badge-live'},
  paused: {label: 'Pausada', cls: 'badge badge-draw'},
  finished: {label: 'Encerrada', cls: 'badge'}
};
let live = null, offset = 0, admin = false;

mountShell();

function teamOf(id) { return live.teams.find(t => t.id === id); }
function teamIndex(id) { return live.teams.findIndex(t => t.id === id); }
function currentMatch() { return live && !live.closed ? live.matches.at(-1) : null; }

function timeLeft(m) { return secondsLeft(m, (Date.now() + offset) / 1000); }

function scoreOf(m, id) { return m.events.filter(e => e.team === id).length; }

function miniTeam(id) {
  return h('div', {class: 'mini-team'},
    h('span', {class: 'team-swatch', style: {'--team': teamColor(teamIndex(id))}}),
    h('b', {text: teamOf(id).name}));
}

function renderMatch(m) {
  const status = STATUS[m.status];
  const [a, b] = m.teams;
  return [
    h('div', {class: 'live-hero-top'},
      h('span', {class: status.cls}, m.status === 'running' ? h('span', {class: 'live-dot'}) : null, status.label),
      h('span', {class: 'muted', text: `Partida ${live.matches.length}`})),
    h('div', {class: 'mini-score', 'aria-label': `${teamOf(a).name} ${scoreOf(m, a)} a ${scoreOf(m, b)} ${teamOf(b).name}`},
      miniTeam(a),
      h('div', {class: 'mini-digits', 'aria-hidden': 'true'}, String(scoreOf(m, a)), h('span', {text: '×'}), String(scoreOf(m, b))),
      miniTeam(b)),
    h('div', {class: 'mini-clock', role: 'timer', 'aria-label': 'Tempo restante'}, icon('timer'), h('span', {id: 'miniClock', text: fmtClock(timeLeft(m))})),
    h('a', {class: 'btn btn-primary btn-lg btn-block', href: '/live.html'}, icon('live'), 'Abrir quadra')
  ];
}

function renderNight() {
  return [
    h('div', {class: 'live-hero-top'}, h('span', {class: 'badge badge-accent', text: 'Noite aberta'})),
    h('h3', {text: 'Times sendo montados'}),
    h('div', {class: 'night-facts'},
      h('span', {class: 'badge', text: `${live.players.length} presentes`}),
      h('span', {class: 'badge', text: `${live.teams.length} times`})),
    h('a', {class: 'btn btn-primary btn-lg btn-block', href: '/live.html'}, icon('live'), 'Ir para a quadra')
  ];
}

function renderIdle() {
  const action = admin
    ? h('a', {class: 'btn btn-primary', href: '/live.html'}, icon('plus'), 'Começar noite')
    : h('a', {class: 'btn btn-ghost', href: '/history.html'}, icon('history'), 'Ver últimos resultados');
  return stateView({iconName: 'ball', title: 'Nenhuma partida rolando', text: 'Quando a noite começar, o placar aparece aqui em tempo real.', action});
}

function renderLive() {
  const body = $('liveBody'), m = currentMatch();
  $('liveCard').removeAttribute('aria-busy');
  markLive(m?.status === 'running');
  if (m) body.replaceChildren(...renderMatch(m));
  else if (live && !live.closed) body.replaceChildren(...renderNight());
  else body.replaceChildren(renderIdle());
  renderQueue();
}

function renderQueue() {
  const body = $('queueBody'), m = currentMatch();
  body.removeAttribute('aria-busy');
  const ids = live && !live.closed ? live.queue : [];
  if (!ids.length) {
    body.replaceChildren(h('p', {class: 'muted', text: m ? 'Sem times na espera. Quem perder volta para a fila.' : 'A fila aparece quando os times forem formados.'}));
    return;
  }
  body.replaceChildren(h('ol', {class: 'list queue-list'}, ids.map(id => h('li', {class: 'row'},
    h('span', {class: 'team-swatch', style: {'--team': teamColor(teamIndex(id))}}),
    h('div', {class: 'row-main'},
      h('span', {class: 'row-title', text: teamOf(id).name}),
      h('span', {class: 'row-sub', text: teamOf(id).players.map(pid => live.players.find(p => p.id === pid)?.name || 'Jogador').join(', ')}))))));
}

function renderTop(rows) {
  const body = $('topBody'), me = getMe();
  body.removeAttribute('aria-busy');
  const top = rankByXp(rows).slice(0, 3);
  if (!top.length) {
    body.replaceChildren(stateView({iconName: 'trophy', title: 'Ranking vazio', text: 'O pódio aparece depois da primeira partida encerrada.'}));
    return;
  }
  body.replaceChildren(h('ol', {class: 'list'}, top.map((p, i) => h('li', {},
    h('a', {class: `row${p.id === me ? ' is-me' : ''}`, href: `/profile.html?id=${p.id}`},
      h('span', {class: 'medal', dataset: {place: String(i + 1)}, text: String(i + 1)}),
      avatar(p, 'sm'),
      h('div', {class: 'row-main'}, h('span', {class: 'row-title', text: p.nickname}), h('span', {}, levelBadge(p.level))),
      h('div', {class: 'row-value'}, String(p.xp), h('small', {text: 'XP'})))))));
}

/** Carrega a noite atual (partida e fila). */
async function loadLive() {
  try {
    live = await api('live');
    if (live) offset = live.server_time * 1000 - Date.now();
    renderLive();
  } catch (e) {
    $('liveBody').replaceChildren(errorView(e.message, loadLive));
  }
}

/** Carrega o top 3 do ranking. */
async function loadTop() {
  $('topBody').replaceChildren(skeleton(3));
  try {
    const data = await api('rankings?period=all');
    renderTop(data.players);
  } catch (e) {
    $('topBody').replaceChildren(errorView(e.message, loadTop));
  }
}

/** Atualiza o cronômetro da partida exibida. */
function tick() {
  const m = currentMatch(), clock = $('miniClock');
  if (m && clock) clock.textContent = fmtClock(timeLeft(m));
}

(async () => {
  $('queueBody').replaceChildren(skeleton(2));
  admin = await session();
  for (const tile of document.querySelectorAll('[data-admin]')) tile.hidden = !admin;
  await Promise.all([loadLive(), loadTop()]);
  setInterval(tick, 500);
  setInterval(() => { if (document.visibilityState === 'visible') loadLive(); }, 5000);
})();
