// Quadra ao vivo: placar, cronômetro, gols e fila de times, com fila offline de comandos.
import {h, icon, toast, confirmDialog, vibrate, reducedMotion, mountShell, markLive, avatar, teamColor, teamInk, fmtClock, voteButtons} from './ui.js';
import {shareNight} from './share-card.js';
import {MATCH_SECONDS, elapsedSeconds, secondsLeft, penaltyLeft, punished, nightSummary} from './metrics.js';

const $ = id => document.getElementById(id);
const STORE = 'futraiz-live-v5';
let csrf = '', d = null, offset = 0, players = [], busy = false, editing = false;
let audio = null, lastStatus = '', lastKey = '';
let pending = [], base = null, offline = false, blocked = false, refreshPromise = null;
let discardBtn = null, lastMatchKey = '', lastScores = null, goalTimer = null;
let wakeLock = null, wakeWanted = false, wakeBusy = false;

mountShell();

/** Chamada à API com o token CSRF; erro HTTP vira exceção com o status. */
async function api(path, method = 'GET', data) {
  const r = await fetch('/api/' + path, {
    method,
    headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  let j = {};
  try { j = await r.json(); } catch { /* resposta sem JSON */ }
  if (!r.ok) {
    const e = Error(typeof j.detail === 'string' ? j.detail : 'Dados inválidos');
    e.status = r.status;
    throw e;
  }
  return j;
}

/* ---------- Auxiliares de DOM ---------- */
function el(tag, text, parent, cls) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  if (parent) parent.append(e);
  return e;
}

function btn(parent, text, fn, {variant = 'btn-ghost', iconName = ''} = {}) {
  const b = el('button', '', parent, `btn ${variant}`);
  b.type = 'button';
  if (iconName) b.append(icon(iconName));
  b.append(text);
  b.onclick = fn;
  return b;
}

function iconBtn(parent, name, label, fn, cls = '') {
  const b = h('button', {type: 'button', class: `icon-btn ${cls}`.trim(), 'aria-label': label, title: label, onclick: fn}, icon(name));
  parent.append(b);
  return b;
}

function cardHead(parent, title, extra) {
  const head = el('div', '', parent, 'card-head');
  el('h2', title, head);
  if (extra) head.append(extra);
  return head;
}

function msg(t, state = 'error') {
  const notice = $('notice');
  notice.dataset.state = state;
  if (notice.textContent !== t) notice.textContent = t;
}

/** Adota o estado vindo do servidor e acerta o desvio entre o relógio do celular e o do servidor. */
function accept(x) { d = x; if (x) offset = x.server_time * 1000 - Date.now(); render(); }

/* ---------- Celebração, som e tela ligada ---------- */
function celebrateGoal(teamName, score, color) {
  const overlay = $('goalCelebration');
  overlay.replaceChildren();
  overlay.style.setProperty('--team', color);
  el('strong', 'GOL!', overlay, 'goal-title');
  el('span', `${teamName} · ${score}`, overlay);
  if (!reducedMotion()) {
    for (let i = 0; i < 14; i++) {
      const particle = el('i', '', overlay);
      particle.style.setProperty('--x', `${(Math.random() - .5) * 260}px`);
      particle.style.setProperty('--y', `${Math.random() * -180 - 40}px`);
      particle.style.setProperty('--delay', `${Math.random() * .12}s`);
    }
  }
  overlay.classList.remove('is-visible');
  void overlay.offsetWidth;
  overlay.classList.add('is-visible');
  vibrate([80, 40, 160]);
  clearTimeout(goalTimer);
  goalTimer = setTimeout(() => overlay.classList.remove('is-visible'), 1500);
}

/** Mantém a tela acesa enquanto a partida estiver rolando (Wake Lock API, quando suportada). */
async function keepAwake(on) {
  wakeWanted = on;
  if (!('wakeLock' in navigator)) return;
  if (!on && wakeLock) {
    const lock = wakeLock;
    wakeLock = null;
    lock.release().catch(() => {});
    return;
  }
  if (!on || wakeLock || wakeBusy || document.visibilityState !== 'visible') return;
  wakeBusy = true;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* o navegador negou o pedido; a partida segue normalmente */ }
  finally { wakeBusy = false; }
  if (!wakeWanted) keepAwake(false);
}

/* ---------- Estado local e sincronização (regras inalteradas) ---------- */
function save() {
  localStorage.setItem(STORE, JSON.stringify({
    pending,
    base,
    players: players.map(p => ({id: p.id, name: p.nickname, nickname: p.nickname, position: p.position, active: p.active})),
    offset,
    admin: !!csrf,
    blocked
  }));
}

/** Jogadores cumprindo punição de vermelho agora (pelo relógio do servidor). */
function expelled(m) {
  return punished(m, Math.floor(elapsedSeconds(m, (Date.now() + offset) / 1000)));
}

/** Simula no celular o mesmo comando que o servidor aplica (match.py), para a tela responder na hora
 * e funcionar sem internet. O servidor continua sendo quem decide. */
function localApply(state, c) {
  const x = structuredClone(state), m = x.matches.at(-1), at = c.at, p = c.payload;
  const elapsed = () => Math.min(MATCH_SECONDS, m.elapsed + (m.status === 'running' ? Math.max(0, at - m.since) : 0));
  const finish = reason => { m.elapsed = elapsed(); m.since = null; m.status = 'finished'; m.reason = reason; };
  const score = () => m.teams.map(i => m.events.filter(e => e.team === i).length);
  if (m?.status === 'running' && elapsed() >= MATCH_SECONDS) finish('time');
  switch (c.action) {
    case 'start':
      if (!m || m.status !== 'ready') throw Error('Estado inválido');
      m.status = 'running';
      m.since = at;
      break;
    case 'resume':
      if (!m || m.status !== 'paused') throw Error('Estado inválido');
      m.status = 'running';
      m.since = at;
      break;
    case 'pause':
      if (!m || m.status !== 'running') throw Error('Partida não está em andamento');
      m.elapsed = elapsed();
      m.since = null;
      m.status = 'paused';
      break;
    case 'end':
      if (!m || !['running', 'paused'].includes(m.status)) throw Error('Estado inválido');
      finish('manual');
      break;
    case 'expire':
      x.expiry_pending = false;
      break;
    case 'goal':
    case 'edit':
    case 'undo': {
      if (!m) throw Error('Crie uma partida');
      if (c.action === 'goal' && m.status !== 'running') throw Error('Inicie ou retome a partida');
      if (c.action === 'goal' && [p.author, p.assist].some(id => punished(m, Math.floor(elapsed())).has(id))) throw Error('Jogador expulso não participa do lance');
      const st = m.status;
      if (c.action === 'undo') m.events.splice(p.index, 1);
      else {
        const e = {
          team: p.team,
          author: p.author,
          assist: p.assist,
          own: p.own,
          second: c.action === 'goal' ? Math.floor(elapsed()) : m.events[p.index].second
        };
        if (c.action === 'goal') m.events.push(e);
        else m.events[p.index] = e;
      }
      if (Math.max(...score()) > 2) throw Error('Placar excede dois gols');
      if (Math.max(...score()) === 2) finish('goals');
      else if (st === 'finished' && m.reason === 'goals') { m.status = 'paused'; m.reason = null; }
      break;
    }
    case 'card': {
      if (!m || !['running', 'paused'].includes(m.status)) throw Error('Inicie a partida para dar cartão');
      if (punished(m, Math.floor(elapsed())).has(p.player)) throw Error('Jogador já expulso');
      m.cards ??= [];
      const secondYellow = p.color === 'yellow' && m.cards.some(k => k.player === p.player && k.color === 'yellow');
      m.cards.push({team: p.team, player: p.player, color: secondYellow ? 'red' : p.color, second_yellow: secondYellow, second: Math.floor(elapsed())});
      break;
    }
    case 'uncard':
      if (!m?.cards?.[p.index]) throw Error('Cartão inexistente');
      m.cards.splice(p.index, 1);
      break;
    case 'next': {
      if (m && m.status !== 'finished') throw Error('Encerre a partida atual');
      const available = [...x.queue, ...(m?.teams || [])];
      const pair = p.teams;
      if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] ||
          pair.some(id => !available.includes(id))) throw Error('Escolha dois times diferentes');
      x.matches.push({teams: pair, events: [], cards: [], status: 'ready', elapsed: 0, since: null, reason: null});
      x.queue = available.filter(id => !pair.includes(id));
      break;
    }
    case 'close':
      if (m && m.status !== 'finished') throw Error('Encerre a partida primeiro');
      x.closed = true;
      break;
    default:
      throw Error('Esta ação exige conexão');
  }
  x.version++;
  return x;
}

/** Recalcula a tela: estado do servidor + comandos ainda não enviados. */
function replay() { d = pending.reduce(localApply, structuredClone(base)); render(); }

/** Mostra a situação da sincronização: conectado, offline, pendências ou conflito. */
function report() {
  $('syncTools').hidden = !offline && !blocked && !pending.length;
  if (discardBtn) discardBtn.hidden = !blocked && !pending.length;
  msg(blocked
    ? (!csrf
      ? 'Sessão expirada. Entre como administrador e clique em Tentar sincronizar.'
      : 'Conflito na sincronização. Registros locais preservados. Exporte ou descarte antes de continuar.')
    : pending.length
      ? `Aguardando sincronização • Pendências: ${pending.length}`
      : offline
        ? (base ? 'Sem conexão — modo offline' : 'Sem conexão. Abra a quadra com internet para carregar a partida.')
        : 'Conectado • dados sincronizados', blocked ? 'error' : offline || pending.length ? 'waiting' : 'ok');
}

/** Envia ao servidor, em ordem, os comandos pendentes. Sem internet, guarda para depois;
 * se o servidor recusar, trava e preserva os registros para o admin decidir. */
async function flush() {
  if (!pending.length || blocked) return;
  try {
    csrf = (await api('me')).csrf;
    while (pending.length) {
      const x = await api('live', 'POST', pending[0]);
      base = x;
      pending.shift();
      save();
    }
    offline = false;
    accept(base);
    save();
    report();
  } catch (e) {
    if (e.status) {
      offline = false;
      blocked = true;
      if (e.status === 401) csrf = '';
      save();
      render();
    } else {
      offline = true;
    }
    report();
  }
}

/** Executa uma ação do admin: aplica na tela, guarda no aparelho e tenta enviar.
 * Criar noite e times exige internet. */
async function cmd(action, payload = {}) {
  if (blocked) { report(); return; }
  if (busy) return;
  if (refreshPromise) await refreshPromise;
  if (blocked) { report(); return; }
  if (busy) return;
  busy = true;
  try {
    if (['create', 'teams'].includes(action)) {
      if (offline || pending.length) throw Error('Conecte para criar noite ou times');
      base = await api('live', 'POST', {action, version: d?.version || 0, payload});
      accept(base);
      save();
    } else {
      if (!d || !csrf) throw Error('Entre como administrador');
      const c = {
        action,
        payload,
        version: d.version,
        night_id: d.id,
        command_id: crypto.randomUUID(),
        at: (Date.now() + offset) / 1000
      };
      const next = localApply(d, c);
      pending.push(c);
      try {
        save();
      } catch {
        pending.pop();
        throw Error('Não foi possível salvar no dispositivo');
      }
      d = next;
      render();
      await flush();
    }
    report();
  } catch (e) {
    if (e.status === 401) {
      csrf = '';
      render();
    }
    msg(e.message);
    toast(e.message, 'error');
  } finally {
    busy = false;
  }
}

function team(id) { return d.teams.find(t => t.id === id); }
function teamIndex(id) { return d.teams.findIndex(t => t.id === id); }
function name(id) { return d.players.find(p => p.id === id)?.name || 'Jogador'; }
function isKeeper(id) { return d.players.find(p => p.id === id)?.position === 'goleiro'; }

function unlock() {
  try {
    audio ??= new AudioContext();
    audio.resume();
  } catch { /* áudio indisponível */ }
  keepAwake(true);
}

function beep() {
  if (!audio) return;
  try {
    const o = audio.createOscillator(), g = audio.createGain();
    o.connect(g);
    g.connect(audio.destination);
    g.gain.value = .2;
    o.frequency.value = 880;
    o.start();
    o.stop(audio.currentTime + .7);
  } catch { /* áudio indisponível */ }
}

/** Roda várias vezes por segundo: atualiza cronômetro e contador de punição e confirma o fim por tempo. */
function tick() {
  const m = d?.matches.at(-1);
  if (!m) return;
  const now = (Date.now() + offset) / 1000;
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
  if (left === 0 && (m.status === 'running' || d.expiry_pending) && !busy && !editing && !refreshPromise && csrf && !blocked) {
    cmd('expire');
  }
}

/* ---------- Campos ---------- */
function select(parent, label, options, value) {
  const l = el('label', '', parent, 'field');
  el('span', label, l, 'field-label');
  const s = el('select', '', l, 'select');
  for (const [v, t] of options) {
    const o = el('option', t, s);
    o.value = v;
  }
  if (value !== undefined && options.some(([v]) => String(v) === String(value))) {
    s.value = String(value);
  }
  return s;
}

/** Grupo de opções grandes (rádio) com .value, como um select, para toque fácil no celular. */
function choiceGroup(parent, legend, options, value, {group, segmented = false, fallbackFirst = false} = {}) {
  const fs = el('fieldset', '', parent, 'field fieldset-reset');
  el('legend', legend, fs, 'field-label');
  const wrap = el('div', '', fs, segmented ? 'segmented' : 'pick-grid');
  for (const [v, t, color] of options) {
    const l = el('label', '', wrap, segmented ? '' : 'chip');
    const input = el('input', '', l);
    input.type = 'radio';
    input.name = group;
    input.value = v;
    input.checked = value !== undefined && value !== null && String(v) === String(value);
    if (color) l.append(h('span', {class: 'team-swatch', style: {'--team': color}}));
    el('span', t, l);
  }
  if (fallbackFirst && !wrap.querySelector(':checked')) wrap.querySelector('input').checked = true;
  Object.defineProperty(fs, 'value', {get: () => fs.querySelector('input:checked')?.value ?? ''});
  return fs;
}

/* ---------- Registro e correção de gol (diálogo) ---------- */
function closeGoalDialog() {
  const dialog = $('goalDialog');
  if (dialog.open) dialog.close();
}

/** Diálogo de registrar ou corrigir gol (time, tipo, autor e assistência). */
function goal(teamId, index = null) {
  editing = true;
  const m = d.matches.at(-1), old = index === null ? null : m.events[index], box = $('goalform');
  const out = index === null ? expelled(m) : new Set();
  const onCourt = id => team(id).players.filter(i => !out.has(i));
  box.replaceChildren();
  const head = el('div', '', box, 'modal-head');
  el('h2', index === null ? 'Registrar gol' : 'Corrigir lance', head).id = 'goalTitle';
  iconBtn(head, 'x', 'Cancelar', closeGoalDialog);
  const body = el('div', '', box, 'modal-body');
  const side = choiceGroup(body, 'Time beneficiado', m.teams.map(i => [i, team(i).name, teamColor(teamIndex(i))]), teamId, {group: 'g-side', fallbackFirst: true});
  const kind = choiceGroup(body, 'Tipo', [['normal', 'Gol normal'], ['own', 'Gol contra']], old?.own ? 'own' : 'normal', {group: 'g-kind', segmented: true, fallbackFirst: true});
  const fields = el('div', '', body, 'form-grid');
  let author, assist;
  function options() {
    fields.replaceChildren();
    const id = Number(side.value), own = kind.value === 'own';
    author = choiceGroup(fields, own ? 'Quem fez contra' : 'Autor do gol', onCourt(own ? m.teams.find(i => i !== id) : id).map(i => [i, name(i)]), old?.author, {group: 'g-author'});
    function assists() {
      assist?.remove();
      assist = null;
      if (!own) {
        assist = choiceGroup(
          fields,
          'Assistência',
          [['', 'Sem assistência'], ...onCourt(id).filter(i => i !== Number(author.value)).map(i => [i, name(i)])],
          old?.assist ?? '',
          {group: 'g-assist', fallbackFirst: true}
        );
      }
    }
    author.onchange = assists;
    assists();
  }
  side.onchange = kind.onchange = options;
  options();
  const actions = el('div', '', box, 'modal-actions');
  btn(actions, 'Cancelar', closeGoalDialog);
  btn(actions, index === null ? 'Confirmar gol' : 'Salvar correção', () => {
    if (!author.value) { msg('Selecione o autor do gol'); toast('Selecione o autor do gol', 'error'); return; }
    const p = {
      team: Number(side.value),
      author: Number(author.value),
      assist: assist?.value ? Number(assist.value) : null,
      own: kind.value === 'own',
      index
    };
    editing = false;
    closeGoalDialog();
    cmd(index === null ? 'goal' : 'edit', p);
  }, {variant: 'btn-primary', iconName: 'check'});
  $('goalDialog').showModal();
}

/* ---------- Cartões (diálogo) ---------- */
function cardDialog() {
  editing = true;
  const m = d.matches.at(-1), box = $('goalform'), out = expelled(m);
  box.replaceChildren();
  const head = el('div', '', box, 'modal-head');
  el('h2', 'Dar cartão', head).id = 'goalTitle';
  iconBtn(head, 'x', 'Cancelar', closeGoalDialog);
  const body = el('div', '', box, 'modal-body');
  const color = choiceGroup(body, 'Cartão', [['yellow', 'Amarelo'], ['red', 'Vermelho']], 'yellow', {group: 'c-color', segmented: true});
  const side = choiceGroup(body, 'Time', m.teams.map(i => [i, team(i).name, teamColor(teamIndex(i))]), m.teams[0], {group: 'c-side'});
  const fields = el('div', '', body, 'form-grid');
  let player;
  function playerOptions() {
    fields.replaceChildren();
    const warned = new Set((m.cards || []).filter(c => c.color === 'yellow').map(c => c.player));
    const ids = team(Number(side.value)).players.filter(i => !out.has(i));
    player = choiceGroup(fields, 'Jogador', ids.map(i => [i, name(i) + (warned.has(i) ? ' (tem amarelo)' : '')]), undefined, {group: 'c-player'});
  }
  side.onchange = playerOptions;
  playerOptions();
  el('p', 'Segundo amarelo vira vermelho. Vermelho tira o jogador por 2 minutos; se o time sofrer gol antes, a punição acaba na hora e ele volta.', body, 'field-hint');
  const actions = el('div', '', box, 'modal-actions');
  btn(actions, 'Cancelar', closeGoalDialog);
  btn(actions, 'Confirmar cartão', () => {
    if (!player.value) { toast('Selecione o jogador', 'error'); return; }
    editing = false;
    closeGoalDialog();
    cmd('card', {team: Number(side.value), player: Number(player.value), color: color.value});
  }, {variant: 'btn-primary', iconName: 'check'});
  $('goalDialog').showModal();
}

function chooseMatch(parent) {
  const box = el('div', '', parent, 'match-picker');
  el('h3', 'Escolha os times da próxima partida', box);
  const row = el('div', '', box, 'match-picker-row');
  const choices = [['', 'Selecione'], ...d.teams.map(t => [t.id, t.name])];
  const first = select(row, 'Primeiro time', choices);
  el('span', '×', row, 'versus');
  const second = select(row, 'Adversário', choices);
  const prepare = btn(box, d.matches.length ? 'Preparar próxima partida' : 'Preparar primeira partida',
    () => cmd('next', {teams: [Number(first.value), Number(second.value)]}), {variant: 'btn-primary btn-lg btn-block', iconName: 'play'});
  function update() {
    for (const [field, other] of [[first, second], [second, first]]) {
      for (const option of field.options) option.disabled = !!option.value && option.value === other.value;
    }
    prepare.disabled = !first.value || !second.value || first.value === second.value;
  }
  first.onchange = second.onchange = update;
  update();
}

/* ---------- Renderização ---------- */
function renderNewNight(setup) {
  cardHead(setup, 'Nova noite');
  if (!csrf) {
    el('p', 'Nenhuma noite em andamento. Entre como administrador para iniciar.', setup, 'muted');
    setup.append(h('a', {class: 'btn btn-primary', href: '/login.html'}, icon('login'), 'Entrar'));
    return;
  }
  const active = players.filter(p => p.active);
  el('p', 'Marque quem está presente. Cada time tem 1 goleiro e 5 jogadores de linha; são necessários pelo menos 2 times completos.', setup, 'muted');
  if (!active.length) {
    setup.append(h('a', {class: 'btn btn-primary', href: '/players.html#novo'}, icon('plus'), 'Cadastrar jogadores'));
    return;
  }
  const summary = el('p', '', setup, 'presence-summary');
  summary.setAttribute('aria-live', 'polite');
  const tools = el('div', '', setup, 'admin-actions');
  const grid = el('div', '', setup, 'presence-grid');
  for (const p of active) {
    const l = el('label', '', grid, 'presence');
    const c = el('input', '', l);
    c.type = 'checkbox';
    c.value = p.id;
    l.append(avatar(p, 'sm'));
    const text = el('span', '', l, 'presence-name');
    el('b', p.nickname, text);
    el('small', p.position === 'goleiro' ? 'Goleiro' : 'Linha', text);
  }
  const update = () => {
    const chosen = [...grid.querySelectorAll('input:checked')].map(x => active.find(p => p.id === Number(x.value)));
    const keepers = chosen.filter(p => p.position === 'goleiro').length, field = chosen.length - keepers;
    const teams = Math.min(keepers, Math.floor(field / 5));
    summary.textContent = `${chosen.length} presentes · ${keepers} goleiros · ${field} de linha → ${teams} ${teams === 1 ? 'time completo' : 'times completos'}`;
    summary.dataset.ok = String(teams >= 2);
  };
  grid.onchange = update;
  btn(tools, 'Marcar todos', () => { for (const c of grid.querySelectorAll('input')) c.checked = true; update(); }, {variant: 'btn-ghost'});
  btn(tools, 'Limpar', () => { for (const c of grid.querySelectorAll('input')) c.checked = false; update(); }, {variant: 'btn-ghost'});
  update();
  const confirm = btn(setup, 'Confirmar presença', () => cmd('create', {players: [...setup.querySelectorAll('input:checked')].map(x => Number(x.value))}), {variant: 'btn-primary btn-lg btn-block', iconName: 'check'});
  confirm.classList.add('sticky-action');
}

function renderManualTeams(setup) {
  const count = Math.min(
    d.players.filter(p => p.position === 'goleiro').length,
    Math.floor(d.players.filter(p => p.position === 'linha').length / 5)
  );
  if (count < 2) {
    msg('São necessários pelo menos 2 goleiros e 10 jogadores de linha');
    toast('São necessários pelo menos 2 goleiros e 10 jogadores de linha', 'error');
    return;
  }
  editing = true;
  let box = setup.querySelector('.manual-teams');
  if (!box) box = el('div', '', setup, 'manual-teams');
  box.replaceChildren();
  const choices = d.players.map(p => [p.id, p.name + ' • ' + p.position]);
  const groups = [];
  for (let i = 0; i < count; i++) {
    const card = el('fieldset', '', box, 'manual-team fieldset-reset');
    const legend = el('legend', '', card, 'field-label');
    legend.append(h('span', {class: 'team-swatch', style: {'--team': teamColor(i)}}), ` Time ${i + 1}`);
    groups.push(Array.from({length: 6}, (_, j) => select(
      card,
      j === 0 ? 'Goleiro' : `Linha ${j}`,
      [['', 'Selecione'], ...choices.filter(([id]) => d.players.find(p => p.id === id).position === (j === 0 ? 'goleiro' : 'linha'))]
    )));
  }
  const actions = el('div', '', box, 'admin-actions');
  btn(actions, 'Salvar times', async () => {
    const raw = groups.map(g => g.map(s => Number(s.value)));
    const flat = raw.flat();
    if (flat.some(id => !id) || new Set(flat).size !== flat.length) {
      msg('Selecione todos os jogadores sem repetir');
      toast('Selecione todos os jogadores sem repetir', 'error');
      return;
    }
    editing = false;
    await cmd('teams', {groups: raw});
  }, {variant: 'btn-primary', iconName: 'check'});
  btn(actions, 'Cancelar', () => { editing = false; render(); });
  box.scrollIntoView({block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth'});
}

function renderNightSetup(setup) {
  cardHead(setup, 'Noite de futsal', h('span', {class: 'badge', text: `${d.players.length} presentes • ${d.teams.length} times`}));
  if (!csrf) {
    el('p', 'Aguardando o administrador montar os times.', setup, 'muted');
    return;
  }
  const tools = el('div', '', setup, 'admin-actions');
  btn(tools, 'Sortear times', () => cmd('teams'), {variant: 'btn-primary', iconName: 'shuffle'});
  btn(tools, 'Montar manualmente', () => renderManualTeams(setup), {iconName: 'edit'});
  if (d.teams.length >= 2) chooseMatch(setup);
  btn(setup, 'Encerrar noite', closeNight, {variant: 'btn-danger btn-block', iconName: 'flag'});
}

async function closeNight() {
  const ok = await confirmDialog({title: 'Encerrar a noite?', message: 'Depois de encerrada, a noite vai para o histórico e não recebe novas partidas.', confirmText: 'Encerrar noite', danger: true});
  if (ok) cmd('close');
}

function teamStatus(t, m) {
  if (m && m.status !== 'finished' && m.teams.includes(t.id)) return h('span', {class: 'badge badge-live', text: 'Em quadra'});
  const pos = d.queue.indexOf(t.id);
  return pos >= 0 ? h('span', {class: 'badge', text: `Na espera · ${pos + 1}º`}) : null;
}

function renderQueue(queue, m) {
  if (!d.teams.length) return;
  cardHead(queue, 'Times', h('span', {class: 'badge', text: `${d.players.length} presentes`}));
  if (m && m.status !== 'finished' && d.queue.length) {
    el('p', 'Na espera: ' + d.queue.map(i => team(i).name).join(' → '), queue, 'queue-line');
  }
  const list = el('ul', '', queue, 'list');
  for (const [i, t] of d.teams.entries()) {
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
      span.append(name(pid));
    }
  }
  const unused = d.players.filter(p => !d.teams.some(t => t.players.includes(p.id)));
  if (unused.length) el('p', 'Sem time: ' + unused.map(p => p.name).join(', '), queue, 'muted');
}

function renderHeader(m) {
  const board = $('board');
  board.dataset.status = m.status;
  board.classList.toggle('match-running', m.status === 'running');
  board.classList.toggle('match-paused', m.status === 'paused');
  board.classList.toggle('match-finished', m.status === 'finished');
  $('matchNumber').textContent = `Partida ${d.matches.length}`;
  $('matchTicker').textContent = 'Tempo único de 7 min · vence quem chegar a 2 gols ou estiver na frente no fim';
  const pill = $('broadcastStatus');
  pill.textContent = {ready: 'Preparando', running: 'Ao vivo', paused: 'Pausada', finished: 'Final'}[m.status];
  pill.dataset.status = m.status;
  const key = d.id + ':' + d.matches.length;
  if (key === lastKey && lastStatus === 'running' && m.status === 'finished') beep();
  lastKey = key;
  lastStatus = m.status;
  const statusText = ({ready: 'Aguardando início', running: 'Bola rolando', paused: 'Partida pausada', finished: 'Partida encerrada'})[m.status];
  if ($('state').textContent !== statusText) $('state').textContent = statusText;
}

function renderScore(m) {
  const score = $('score'), goals = $('goalButtons');
  score.replaceChildren();
  goals.replaceChildren();
  const currentScores = m.teams.map(id => m.events.filter(e => e.team === id).length);
  const matchKey = d.id + ':' + d.matches.length;
  if (matchKey !== lastMatchKey) {
    lastMatchKey = matchKey;
    lastScores = currentScores;
  }
  const changedTeam = lastScores ? currentScores.findIndex((s, i) => s > lastScores[i]) : -1;
  const cards = [];
  for (const [index, id] of m.teams.entries()) {
    if (index === 1) el('span', '×', score, 'score-sep');
    const card = el('div', '', score, 'score-team');
    card.dataset.team = id;
    card.style.setProperty('--team', teamColor(teamIndex(id)));
    card.style.setProperty('--team-ink', teamInk(teamIndex(id)));
    el('span', team(id).name, card, 'team-name');
    el('strong', String(currentScores[index]), card, 'score-value');
    const penalty = el('span', '', card, 'penalty num');
    penalty.dataset.team = id;
    cards.push(card);
    if (csrf && m.status === 'running') {
      const goalButton = btn(goals, `Gol ${team(id).name}`, () => goal(id), {variant: 'goal-btn', iconName: 'ball'});
      goalButton.style.setProperty('--team', teamColor(teamIndex(id)));
      goalButton.style.setProperty('--team-ink', teamInk(teamIndex(id)));
      goalButton.setAttribute('aria-label', 'Registrar gol para ' + team(id).name);
    }
  }
  if (changedTeam >= 0) {
    cards[changedTeam].classList.add('score-pop');
    celebrateGoal(team(m.teams[changedTeam]).name, currentScores[changedTeam], teamInk(teamIndex(m.teams[changedTeam])));
  }
  lastScores = currentScores;
}

async function endMatch() {
  const ok = await confirmDialog({title: 'Encerrar a partida?', message: 'O placar atual vira o resultado final e conta para o ranking.', confirmText: 'Encerrar partida', danger: true});
  if (ok) cmd('end');
}

async function undoLast(m) {
  const index = m.events.length - 1, e = m.events[index];
  const ok = await confirmDialog({title: 'Desfazer o último gol?', message: `Remove o gol de ${name(e.author)} para ${team(e.team).name}.`, confirmText: 'Desfazer gol', danger: true});
  if (ok) cmd('undo', {index});
}

function renderControls(m) {
  const controls = $('controls');
  controls.replaceChildren();
  if (!csrf) return;
  if (m.status === 'ready') {
    btn(controls, 'Iniciar partida', () => { unlock(); cmd('start'); }, {variant: 'btn-primary btn-lg control-main', iconName: 'play'});
  }
  if (m.status === 'running') {
    btn(controls, 'Pausar', () => cmd('pause'), {variant: 'btn-lg control-main', iconName: 'pause'});
  }
  if (m.status === 'paused') {
    btn(controls, 'Retomar partida', () => { unlock(); cmd('resume'); }, {variant: 'btn-primary btn-lg control-main', iconName: 'play'});
  }
  if (['running', 'paused'].includes(m.status) && m.events.length) {
    btn(controls, 'Desfazer último gol', () => undoLast(m), {variant: 'btn-ghost btn-lg', iconName: 'undo'});
  }
  if (['running', 'paused'].includes(m.status)) {
    btn(controls, 'Cartão', cardDialog, {variant: 'btn-ghost btn-lg'}).prepend(h('span', {class: 'card-chip card-yellow', 'aria-hidden': 'true'}));
    btn(controls, 'Encerrar partida', endMatch, {variant: 'btn-danger btn-lg', iconName: 'flag'});
  }
  if (m.status === 'finished') {
    chooseMatch(controls);
    btn(controls, 'Encerrar noite', closeNight, {variant: 'btn-danger btn-block', iconName: 'flag'});
  }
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
    if (kind === 'card') { renderCardEvent(row, e, i); return; }
    const text = el('div', '', row, 'event-text');
    el('b', name(e.author) + (e.own ? ' (contra)' : ''), text);
    el('small', team(e.team).name + (!e.own && e.assist ? ' · assistência: ' + name(e.assist) : ''), text);
    if (csrf) {
      iconBtn(row, 'edit', 'Corrigir lance', () => goal(e.team, i));
      iconBtn(row, 'undo', 'Desfazer lance', async () => {
        const ok = await confirmDialog({title: 'Remover lance?', message: `Remove o gol de ${name(e.author)}.`, confirmText: 'Remover', danger: true});
        if (ok) cmd('undo', {index: i});
      }, 'danger');
    }
  });
}

function renderCardEvent(row, c, index) {
  el('span', '', row, `card-chip card-${c.color}`).setAttribute('aria-hidden', 'true');
  const text = el('div', '', row, 'event-text');
  const kind = c.color === 'yellow' ? 'Amarelo' : c.second_yellow ? 'Vermelho (2º amarelo)' : 'Vermelho';
  el('b', name(c.player), text);
  el('small', `${team(c.team).name} · ${kind}`, text);
  if (!csrf) return;
  iconBtn(row, 'undo', 'Desfazer cartão', async () => {
    const ok = await confirmDialog({title: 'Remover cartão?', message: `Remove o cartão de ${name(c.player)}.`, confirmText: 'Remover', danger: true});
    if (ok) cmd('uncard', {index});
  }, 'danger');
}

/** Redesenha a quadra conforme a fase: nova noite, montar times ou partida em andamento. */
function render() {
  if (editing) return;
  renderSummary();
  const setup = $('setup'), board = $('board'), queue = $('queue');
  setup.replaceChildren();
  queue.replaceChildren();
  board.hidden = true;
  $('eventsCard').hidden = true;
  $('expandBoard').hidden = true;
  setup.hidden = false;
  const m = d && !d.closed ? d.matches.at(-1) : null;
  keepAwake(m?.status === 'running');
  markLive(m?.status === 'running');
  if (!d || d.closed) { renderNewNight(setup); return; }
  renderQueue(queue, m);
  if (!m) { renderNightSetup(setup); return; }
  setup.hidden = true;
  board.hidden = false;
  $('eventsCard').hidden = false;
  $('expandBoard').hidden = false;
  renderHeader(m);
  renderScore(m);
  renderControls(m);
  renderEvents(m);
  tick();
}

/** Resumo da noite com botão de compartilhar o card de imagem e o texto (share-card.js). */
function renderSummary() {
  const box = $('history');
  box.replaceChildren();
  if (!d) return;
  const games = d.matches.filter(m => m.status === 'finished');
  if (!games.length) return;
  cardHead(box, 'Resumo da noite');
  const {results, highlights} = nightSummary(d);
  const list = el('ol', '', box, 'list summary-list');
  for (const {a, b, sa, sb} of results) {
    const item = el('li', '', list, 'summary-game');
    el('span', team(a).name, item, sa > sb ? 'winner' : '');
    el('b', `${sa} × ${sb}`, item, 'num');
    el('span', team(b).name, item, sb > sa ? 'winner' : '');
  }
  const ul = el('ul', '', box, 'highlights');
  for (const line of highlights) el('li', line, ul);
  if (d.closed && d.vote_until > Date.now() / 1000) box.append(voteButtons(d.id));
  btn(box, 'Compartilhar no WhatsApp', () => {
    if (pending.length || blocked) { msg('Sincronize antes de compartilhar'); toast('Sincronize antes de compartilhar', 'error'); return; }
    shareNight(d).catch(() => toast('Não foi possível gerar a imagem', 'error'));
  }, {variant: 'btn-ghost btn-block', iconName: 'share'});
}

/** Baixa os comandos não sincronizados em JSON, para não perder nada num conflito. */
function exportPending() {
  const blob = new Blob([JSON.stringify({base, pending}, null, 2)], {type: 'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'futraiz-pendencias.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Busca o estado no servidor de tempos em tempos (ou envia pendências primeiro). */
async function refresh() {
  if (busy || editing) return;
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      if (blocked) return;
      if (pending.length) { await flush(); return; }
      const x = await api('live');
      offline = false;
      if (x?.id !== d?.id || x?.version !== d?.version || x?.matches.at(-1)?.status !== d?.matches.at(-1)?.status) {
        base = x;
        accept(x);
      } else if (x) {
        base = x;
        offset = x.server_time * 1000 - Date.now();
      }
      save();
      report();
    } catch {
      offline = true;
      report();
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

/** Confere se a sessão de admin ainda vale e mostra ou esconde os controles. */
async function syncAuth() {
  try {
    const me = await api('me');
    if (me.csrf !== csrf) { csrf = me.csrf; render(); }
  } catch (e) {
    if (e.status && csrf) { csrf = ''; render(); }
  }
}

/* ---------- Placar em tela cheia ---------- */
function setupExpand() {
  const toggle = $('expandBoard');
  const label = toggle.querySelector('span');
  function expand(active) {
    document.body.classList.toggle('expanded', active);
    toggle.setAttribute('aria-pressed', String(active));
    label.textContent = active ? 'Sair da tela cheia' : 'Tela cheia';
    toggle.querySelector('use').setAttribute('href', `/assets/icons.svg#${active ? 'shrink' : 'expand'}`);
    if (active) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  toggle.onclick = () => expand(!document.body.classList.contains('expanded'));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('expanded') && !$('goalDialog').open) {
      expand(false);
      toggle.focus();
    }
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && document.body.classList.contains('expanded')) expand(false);
  });
  new MutationObserver(() => { if ($('board').hidden && document.body.classList.contains('expanded')) expand(false); })
    .observe($('board'), {attributes: true, attributeFilter: ['hidden']});
}

/* ---------- Início ---------- */
(async () => {
  $('goalDialog').addEventListener('close', () => { editing = false; render(); });
  setupExpand();
  try {
    const cached = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (cached) {
      base = cached.base || null;
      pending = Array.isArray(cached.pending) ? cached.pending : [];
      offset = cached.offset || 0;
      blocked = Boolean(cached.blocked);
      players = (cached.players || []).map(p => ({id: p.id, name: p.nickname, nickname: p.nickname, position: p.position, active: p.active}));
      offline = true;
      if (cached.admin) csrf = 'offline';
      if (base) replay();
    }
  } catch (e) { msg('Cache local inválido: ' + e.message); }
  try { csrf = (await api('me')).csrf; } catch (e) { if (e.status) { csrf = ''; if (base) render(); } }
  try {
    players = await api('players');
    if (!pending.length) {
      base = await api('live');
      accept(base);
      offline = false;
      save();
    } else await flush();
  } catch { offline = true; }
  const tools = $('syncTools');
  btn(tools, 'Exportar pendências', exportPending, {iconName: 'download'});
  btn(tools, 'Tentar sincronizar', async () => {
    if (busy) return;
    if (refreshPromise) await refreshPromise;
    blocked = false;
    save();
    await syncAuth();
    await refresh();
    report();
  }, {variant: 'btn-primary', iconName: 'refresh'});
  discardBtn = btn(tools, 'Descartar pendências', async () => {
    if (!pending.length && !blocked) return;
    const ok = await confirmDialog({title: 'Descartar pendências?', message: 'Os comandos locais ainda não sincronizados serão apagados e a partida será recarregada do servidor.', confirmText: 'Descartar', danger: true});
    if (!ok) return;
    if (refreshPromise) await refreshPromise;
    pending = [];
    blocked = false;
    save();
    await syncAuth();
    await refresh();
    report();
  }, {variant: 'btn-danger', iconName: 'trash'});
  report();
  setInterval(tick, 250);
  setInterval(refresh, 2000);
  window.addEventListener('online', async () => { await syncAuth(); await refresh(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    syncAuth();
    keepAwake(wakeWanted);
  });
})();
