// Partida em andamento: placar, cronômetro, controles do admin, linha do tempo, times e resumo da noite.
import {$, h, icon, toast, confirmDialog, teamColor, teamInk, fmtClock, voteButtons} from '../ui.js';
import {MATCH_SECONDS, elapsedSeconds, secondsLeft, penaltyLeft, nightSummary} from '../metrics.js';
import {shareNight} from '../share-card.js';
import {cardDialog, goalDialog} from './dialogs.js';
import {btn, cardHead, el, iconBtn, msg} from './dom.js';
import {celebrateGoal, unlockAudio, whistle} from './effects.js';
import {chooseMatch, closeNight} from './setup.js';
import {cmd} from './sync.js';
import {state, serverNow, team, teamIndex, playerName, isKeeper} from './state.js';

const STATUS_PILL = {ready: 'Preparando', running: 'Ao vivo', paused: 'Pausada', finished: 'Final'};
const STATUS_TEXT = {ready: 'Aguardando início', running: 'Bola rolando', paused: 'Partida pausada', finished: 'Partida encerrada'};

// Lembram a última partida desenhada, para apitar no fim e comemorar só o gol novo.
let lastKey = '', lastStatus = '', lastScoreKey = '', lastScores = null;

const matchKey = () => state.night.id + ':' + state.night.matches.length;

/** Roda várias vezes por segundo: cronômetro, contador de punição e confirmação do fim por tempo. */
export function tick() {
  const m = state.night?.matches.at(-1);
  if (!m) return;
  const now = serverNow();
  const left = secondsLeft(m, now);
  const elapsed = elapsedSeconds(m, now);
  const clock = $('clock'), board = $('board');
  const text = fmtClock(left);
  if (clock.textContent !== text) clock.textContent = text;
  const urgent = m.status === 'running' && left <= 60;
  clock.dataset.urgent = String(urgent);
  board.dataset.clock = urgent ? 'urgent' : 'normal';
  board.style.setProperty('--match-progress', `${Math.min(100, elapsed / MATCH_SECONDS * 100)}%`);
  for (const pen of board.querySelectorAll('.penalty')) {
    const rest = penaltyLeft(m, Number(pen.dataset.team), elapsed);
    const label = rest ? 'Punição ' + fmtClock(rest) : '';
    if (pen.textContent !== label) pen.textContent = label;
  }
  const idle = !state.busy && !state.editing && !state.refreshing && state.csrf && !state.blocked;
  if (left === 0 && (m.status === 'running' || state.night.expiry_pending) && idle) cmd('expire');
}

function teamStatus(t, m) {
  if (m && m.status !== 'finished' && m.teams.includes(t.id)) return h('span', {class: 'badge badge-live', text: 'Em quadra'});
  const pos = state.night.queue.indexOf(t.id);
  return pos >= 0 ? h('span', {class: 'badge', text: `Na espera · ${pos + 1}º`}) : null;
}

export function renderQueue(queue, m) {
  const {night} = state;
  if (!night.teams.length) return;
  cardHead(queue, 'Times', h('span', {class: 'badge', text: `${night.players.length} presentes`}));
  if (m && m.status !== 'finished' && night.queue.length) {
    el('p', 'Na espera: ' + night.queue.map(i => team(i).name).join(' → '), queue, 'queue-line');
  }
  const list = el('ul', '', queue, 'list');
  for (const [i, t] of night.teams.entries()) {
    const item = el('li', '', list, 'team-card');
    item.style.setProperty('--team', teamColor(i));
    const head = el('div', '', item, 'team-card-head');
    head.append(h('span', {class: 'team-swatch'}));
    el('b', t.name, head);
    const status = teamStatus(t, m);
    if (status) head.append(status);
    const roster = el('p', '', item, 'team-roster');
    for (const pid of t.players) {
      const span = el('span', '', roster);
      if (isKeeper(pid)) span.append(icon('shield'));
      span.append(playerName(pid));
    }
  }
  const unused = night.players.filter(p => !night.teams.some(t => t.players.includes(p.id)));
  if (unused.length) el('p', 'Sem time: ' + unused.map(p => p.name).join(', '), queue, 'muted');
}

function renderHeader(m) {
  const board = $('board');
  board.dataset.status = m.status;
  board.classList.toggle('match-running', m.status === 'running');
  board.classList.toggle('match-paused', m.status === 'paused');
  board.classList.toggle('match-finished', m.status === 'finished');
  $('matchNumber').textContent = `Partida ${state.night.matches.length}`;
  $('matchTicker').textContent = 'Tempo único de 7 min · vence quem chegar a 2 gols ou estiver na frente no fim';
  const pill = $('broadcastStatus');
  pill.textContent = STATUS_PILL[m.status];
  pill.dataset.status = m.status;
  const key = matchKey();
  if (key === lastKey && lastStatus === 'running' && m.status === 'finished') whistle();
  lastKey = key;
  lastStatus = m.status;
  if ($('state').textContent !== STATUS_TEXT[m.status]) $('state').textContent = STATUS_TEXT[m.status];
}

function renderScore(m) {
  const score = $('score'), goals = $('goalButtons');
  score.replaceChildren();
  goals.replaceChildren();
  const current = m.teams.map(id => m.events.filter(e => e.team === id).length);
  if (matchKey() !== lastScoreKey) {
    lastScoreKey = matchKey();
    lastScores = current;
  }
  const scored = lastScores ? current.findIndex((s, i) => s > lastScores[i]) : -1;
  const cards = [];
  for (const [index, id] of m.teams.entries()) {
    if (index === 1) el('span', '×', score, 'score-sep');
    const card = el('div', '', score, 'score-team');
    card.dataset.team = id;
    card.style.setProperty('--team', teamColor(teamIndex(id)));
    card.style.setProperty('--team-ink', teamInk(teamIndex(id)));
    el('span', team(id).name, card, 'team-name');
    el('strong', String(current[index]), card, 'score-value');
    el('span', '', card, 'penalty num').dataset.team = id;
    cards.push(card);
    if (state.csrf && m.status === 'running') {
      const goalButton = btn(goals, `Gol ${team(id).name}`, () => goalDialog(id), {variant: 'goal-btn', iconName: 'ball'});
      goalButton.style.setProperty('--team', teamColor(teamIndex(id)));
      goalButton.style.setProperty('--team-ink', teamInk(teamIndex(id)));
      goalButton.setAttribute('aria-label', 'Registrar gol para ' + team(id).name);
    }
  }
  if (scored >= 0) {
    const id = m.teams[scored];
    cards[scored].classList.add('score-pop');
    celebrateGoal(team(id).name, current[scored], teamInk(teamIndex(id)));
  }
  lastScores = current;
}

async function confirmThen(options, action, payload) {
  if (await confirmDialog({danger: true, ...options})) cmd(action, payload);
}

function renderControls(m) {
  const controls = $('controls');
  controls.replaceChildren();
  if (!state.csrf) return;
  const live = ['running', 'paused'].includes(m.status);
  if (m.status === 'ready') {
    btn(controls, 'Iniciar partida', () => { unlockAudio(); cmd('start'); }, {variant: 'btn-primary btn-lg control-main', iconName: 'play'});
  }
  if (m.status === 'running') {
    btn(controls, 'Pausar', () => cmd('pause'), {variant: 'btn-lg control-main', iconName: 'pause'});
  }
  if (m.status === 'paused') {
    btn(controls, 'Retomar partida', () => { unlockAudio(); cmd('resume'); }, {variant: 'btn-primary btn-lg control-main', iconName: 'play'});
  }
  if (live && m.events.length) {
    const index = m.events.length - 1, e = m.events[index];
    btn(controls, 'Desfazer último gol', () => confirmThen({
      title: 'Desfazer o último gol?',
      message: `Remove o gol de ${playerName(e.author)} para ${team(e.team).name}.`,
      confirmText: 'Desfazer gol'
    }, 'undo', {index}), {variant: 'btn-ghost btn-lg', iconName: 'undo'});
  }
  if (live) {
    btn(controls, 'Cartão', cardDialog, {variant: 'btn-ghost btn-lg'}).prepend(h('span', {class: 'card-chip card-yellow', 'aria-hidden': 'true'}));
    btn(controls, 'Encerrar partida', () => confirmThen({
      title: 'Encerrar a partida?',
      message: 'O placar atual vira o resultado final e conta para o ranking.',
      confirmText: 'Encerrar partida'
    }, 'end'), {variant: 'btn-danger btn-lg', iconName: 'flag'});
  }
  if (m.status === 'finished') {
    chooseMatch(controls);
    btn(controls, 'Encerrar noite', closeNight, {variant: 'btn-danger btn-block', iconName: 'flag'});
  }
}

function goalRow(row, e, index) {
  const text = el('div', '', row, 'event-text');
  el('b', playerName(e.author) + (e.own ? ' (contra)' : ''), text);
  el('small', team(e.team).name + (!e.own && e.assist ? ' · assistência: ' + playerName(e.assist) : ''), text);
  if (!state.csrf) return;
  iconBtn(row, 'edit', 'Corrigir lance', () => goalDialog(e.team, index));
  iconBtn(row, 'undo', 'Desfazer lance', () => confirmThen({
    title: 'Remover lance?', message: `Remove o gol de ${playerName(e.author)}.`, confirmText: 'Remover'
  }, 'undo', {index}), 'danger');
}

function cardRow(row, c, index) {
  el('span', '', row, `card-chip card-${c.color}`).setAttribute('aria-hidden', 'true');
  const text = el('div', '', row, 'event-text');
  const kind = c.color === 'yellow' ? 'Amarelo' : c.second_yellow ? 'Vermelho (2º amarelo)' : 'Vermelho';
  el('b', playerName(c.player), text);
  el('small', `${team(c.team).name} · ${kind}`, text);
  if (!state.csrf) return;
  iconBtn(row, 'undo', 'Desfazer cartão', () => confirmThen({
    title: 'Remover cartão?', message: `Remove o cartão de ${playerName(c.player)}.`, confirmText: 'Remover'
  }, 'uncard', {index}), 'danger');
}

function renderEvents(m) {
  const events = $('events');
  events.replaceChildren();
  const items = [
    ...m.events.map((e, i) => ({kind: 'goal', e, i})),
    ...(m.cards || []).map((e, i) => ({kind: 'card', e, i}))
  ].sort((a, b) => b.e.second - a.e.second || b.i - a.i);
  if (!items.length) {
    el('li', 'Nenhum lance ainda. Gols e cartões aparecem aqui.', events, 'timeline-empty');
    return;
  }
  items.forEach(({kind, e, i}, position) => {
    const row = el('li', '', events, 'event-row');
    row.style.setProperty('--team', teamColor(teamIndex(e.team)));
    if (position === 0) row.classList.add('event-latest');
    el('span', `${Math.floor(e.second / 60)}:${String(e.second % 60).padStart(2, '0')}`, row, 'event-time num');
    (kind === 'card' ? cardRow : goalRow)(row, e, i);
  });
}

export function renderMatch(m) {
  renderHeader(m);
  renderScore(m);
  renderControls(m);
  renderEvents(m);
  tick();
}

/** Resumo da noite com votação do melhor da noite e o card de imagem para compartilhar. */
export function renderSummary() {
  const box = $('history');
  box.replaceChildren();
  const {night} = state;
  if (!night?.matches.some(m => m.status === 'finished')) return;
  cardHead(box, 'Resumo da noite');
  const {results, highlights} = nightSummary(night);
  const list = el('ol', '', box, 'list summary-list');
  for (const {a, b, sa, sb} of results) {
    const item = el('li', '', list, 'summary-game');
    el('span', team(a).name, item, sa > sb ? 'winner' : '');
    el('b', `${sa} × ${sb}`, item, 'num');
    el('span', team(b).name, item, sb > sa ? 'winner' : '');
  }
  const ul = el('ul', '', box, 'highlights');
  for (const line of highlights) el('li', line, ul);
  if (night.closed && night.vote_until > Date.now() / 1000) box.append(voteButtons(night.id));
  btn(box, 'Compartilhar no WhatsApp', () => {
    if (state.pending.length || state.blocked) { msg('Sincronize antes de compartilhar'); toast('Sincronize antes de compartilhar', 'error'); return; }
    shareNight(night).catch(() => toast('Não foi possível gerar a imagem', 'error'));
  }, {variant: 'btn-ghost btn-block', iconName: 'share'});
}
