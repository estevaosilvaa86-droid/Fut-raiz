'use strict';
const $ = id => document.getElementById(id);
const STORE = 'futraiz-live-v5';
let csrf = '', d = null, offset = 0, players = [], busy = false, editing = false;
let audio = null, lastStatus = '', lastKey = '';
let pending = [], base = null, offline = false, blocked = false, refreshPromise = null;
let discardBtn = null, lastMatchKey = '', lastScores = null, goalTimer = null;

async function api(path, method = 'GET', data) {
  const r = await fetch('/api/' + path, {
    method,
    headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  let j = {};
  try { j = await r.json(); } catch {}
  if (!r.ok) {
    const e = Error(typeof j.detail === 'string' ? j.detail : 'Dados inválidos');
    e.status = r.status;
    throw e;
  }
  return j;
}

function el(tag, text, parent) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (parent) parent.append(e);
  return e;
}

function btn(parent, text, fn) {
  const b = el('button', text, parent);
  b.type = 'button';
  b.className = 'option-card';
  b.onclick = fn;
  return b;
}

function msg(t, state = 'error') {
  const notice = $('notice');
  notice.dataset.state = state;
  if (notice.textContent !== t) notice.textContent = t;
}
function accept(x) { d = x; if (x) offset = x.server_time * 1000 - Date.now(); render(); }

function celebrateGoal(teamName, score) {
  const overlay = $('goalCelebration');
  if (!overlay) return;
  overlay.replaceChildren();
  const title = el('strong', 'GOOOOL!', overlay);
  title.className = 'goal-title';
  el('span', `${teamName} • ${score}`, overlay);
  for (let i = 0; i < 18; i++) {
    const particle = el('i', '', overlay);
    particle.style.setProperty('--x', `${(Math.random() - .5) * 280}px`);
    particle.style.setProperty('--y', `${Math.random() * -220 - 40}px`);
    particle.style.setProperty('--delay', `${Math.random() * .18}s`);
    particle.style.setProperty('--color', i % 3 === 0 ? '#ff4d6d' : i % 3 === 1 ? '#9b7cf6' : '#f7c948');
  }
  overlay.classList.remove('is-visible');
  void overlay.offsetWidth;
  overlay.classList.add('is-visible');
  clearTimeout(goalTimer);
  goalTimer = setTimeout(() => overlay.classList.remove('is-visible'), 1700);
}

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

function localApply(state, c) {
  const x = structuredClone(state), m = x.matches.at(-1), at = c.at, p = c.payload;
  const elapsed = () => Math.min(420, m.elapsed + (m.status === 'running' ? Math.max(0, at - m.since) : 0));
  const finish = reason => { m.elapsed = elapsed(); m.since = null; m.status = 'finished'; m.reason = reason; };
  const score = () => m.teams.map(i => m.events.filter(e => e.team === i).length);
  if (m?.status === 'running' && elapsed() >= 420) finish('time');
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
    case 'next': {
      if (m && m.status !== 'finished') throw Error('Encerre a partida atual');
      const available = [...x.queue, ...(m?.teams || [])];
      const pair = p.teams;
      if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] ||
          pair.some(id => !available.includes(id))) throw Error('Escolha dois times diferentes');
      x.matches.push({teams: pair, events: [], status: 'ready', elapsed: 0, since: null, reason: null});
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

function replay() { d = pending.reduce(localApply, structuredClone(base)); render(); }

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
      } catch (e) {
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
  } finally {
    busy = false;
  }
}

function team(id) { return d.teams.find(t => t.id === id); }
function name(id) { return d.players.find(p => p.id === id)?.name || 'Jogador'; }

function unlock() {
  try {
    audio ??= new AudioContext();
    audio.resume();
    if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {});
  } catch {}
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
  } catch {}
}

function tick() {
  const m = d?.matches.at(-1);
  if (!m) return;
  const elapsed = m.elapsed + (m.status === 'running' ? Math.max(0, (Date.now() + offset) / 1000 - m.since) : 0);
  const left = Math.max(0, Math.ceil(420 - elapsed));
  const clock = $('clock'), board = $('board');
  clock.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
  const urgent = m.status === 'running' && left <= 60;
  clock.dataset.urgent = String(urgent);
  board.dataset.clock = urgent ? 'urgent' : 'normal';
  board.style.setProperty('--match-progress', `${Math.min(100, elapsed / 420 * 100)}%`);
  if (left === 0 && (m.status === 'running' || d.expiry_pending) && !busy && !editing && !refreshPromise && csrf && !blocked) {
    cmd('expire');
  }
}

function select(parent, label, options, value) {
  const l = el('label', label, parent), s = el('select', '', l);
  for (const [v, t] of options) {
    const o = el('option', t, s);
    o.value = v;
  }
  if (value !== undefined && options.some(([v]) => String(v) === String(value))) {
    s.value = String(value);
  }
  return s;
}

function goal(teamId, index = null) {
  editing = true;
  const m = d.matches.at(-1), old = index === null ? null : m.events[index], box = $('goalform');
  box.replaceChildren();
  el('h2', index === null ? 'Registrar gol' : 'Corrigir lance', box);
  const side = select(box, 'Time beneficiado', m.teams.map(i => [i, team(i).name]), teamId);
  const kind = select(box, 'Tipo', [['normal', 'Gol normal'], ['own', 'Gol contra']], old?.own ? 'own' : 'normal');
  const fields = el('div', '', box);
  let author, assist;
  function options() {
    fields.replaceChildren();
    const id = Number(side.value), own = kind.value === 'own';
    author = select(fields, 'Autor', team(own ? m.teams.find(i => i !== id) : id).players.map(i => [i, name(i)]), old?.author);
    function assists() {
      assist?.parentElement.remove();
      assist = null;
      if (!own) {
        assist = select(
          fields,
          'Assistência',
          [['', 'Sem assistência'], ...team(id).players.filter(i => i !== Number(author.value)).map(i => [i, name(i)])],
          old?.assist ?? ''
        );
      }
    }
    author.onchange = assists;
    assists();
  }
  side.onchange = kind.onchange = options;
  options();
  btn(box, 'Confirmar', () => {
    if (!author.value) { msg('Selecione o autor do gol'); return; }
    const p = {
      team: Number(side.value),
      author: Number(author.value),
      assist: assist?.value ? Number(assist.value) : null,
      own: kind.value === 'own',
      index
    };
    editing = false;
    box.replaceChildren();
    cmd(index === null ? 'goal' : 'edit', p);
  });
  btn(box, 'Cancelar', () => {
    editing = false;
    box.replaceChildren();
    render();
  });
}

function chooseMatch(parent) {
  const box = el('div', '', parent);
  box.className = 'match-picker';
  el('h2', 'Escolha os times', box);
  const choices = [['', 'Selecione'], ...d.teams.map(t => [t.id, t.name])];
  const first = select(box, 'Primeiro time', choices);
  const second = select(box, 'Adversário', choices);
  const prepare = btn(box, d.matches.length ? 'Preparar próxima partida' : 'Preparar primeira partida',
    () => cmd('next', {teams: [Number(first.value), Number(second.value)]}));
  function update() {
    for (const [field, other] of [[first, second], [second, first]]) {
      for (const option of field.options) option.disabled = !!option.value && option.value === other.value;
    }
    prepare.disabled = !first.value || !second.value || first.value === second.value;
  }
  first.onchange = second.onchange = update;
  update();
}

function render() {
  if (editing) return;
  renderSummary();
  const setup = $('setup'), board = $('board'), queue = $('queue');
  setup.replaceChildren();
  queue.replaceChildren();
  board.hidden = true;
  setup.hidden = false;
  if (!d || d.closed) {
    el('h2', 'Nova noite', setup);
    if (csrf) {
      el('p', 'Cada time tem 1 goleiro e 5 jogadores de linha. Selecione pelo menos 2 times completos.', setup);
      for (const p of players.filter(p => p.active)) {
        const l = el('label', '', setup);
        l.className = 'check';
        const c = el('input', '', l);
        c.type = 'checkbox';
        c.value = p.id;
        el('span', p.nickname + ' • ' + p.position, l);
      }
      btn(setup, 'Confirmar presença', () => cmd('create', {players: [...setup.querySelectorAll('input:checked')].map(x => Number(x.value))}));
    } else el('p', 'Entre como administrador para iniciar.', setup);
    return;
  }
  el('h2', 'Noite de futsal', setup);
  el('p', `${d.players.length} presentes • ${d.teams.length} times`, setup);
  const m = d.matches.at(-1);
  if (!m && csrf) {
    btn(setup, 'Sortear times', () => cmd('teams'));
    btn(setup, 'Montar manualmente', () => {
      const count = Math.min(
        d.players.filter(p => p.position === 'goleiro').length,
        Math.floor(d.players.filter(p => p.position === 'linha').length / 5)
      );
      if (count < 2) {
        msg('São necessários pelo menos 2 goleiros e 10 jogadores de linha');
        return;
      }
      editing = true;
      let box = setup.querySelector('.manual-teams');
      if (!box) {
        box = el('div', '', setup);
        box.className = 'manual-teams';
      }
      box.replaceChildren();
      const choices = d.players.map(p => [p.id, p.name + ' • ' + p.position]);
      const groups = [];
      for (let i = 0; i < count; i++) {
        el('h2', `Time ${i + 1}`, box);
        groups.push(Array.from({length: 6}, (_, j) => select(
          box,
          j === 0 ? 'Goleiro' : `Linha ${j}`,
          [['', 'Selecione'], ...choices.filter(([id]) => d.players.find(p => p.id === id).position === (j === 0 ? 'goleiro' : 'linha'))]
        )));
      }
      btn(box, 'Salvar times', async () => {
        const raw = groups.map(g => g.map(s => Number(s.value)));
        const flat = raw.flat();
        if (flat.some(id => !id) || new Set(flat).size !== flat.length) {
          msg('Selecione todos os jogadores sem repetir');
          return;
        }
        editing = false;
        await cmd('teams', {groups: raw});
      });
      btn(box, 'Cancelar', () => { editing = false; render(); });
    });
    if (d.teams.length >= 2) chooseMatch(setup);
  }
  for (const t of d.teams) el('p', t.name + ': ' + t.players.map(name).join(', '), queue);
  const unused = d.players.filter(p => !d.teams.some(t => t.players.includes(p.id)));
  if (d.teams.length && unused.length) el('p', 'Sem time: ' + unused.map(p => p.name).join(', '), queue);
  if (m && m.status !== 'finished' && d.queue.length) el('h2', 'Na espera: ' + d.queue.map(i => team(i).name).join(' → '), queue);
  if (!m) { if (csrf) btn(setup, 'Encerrar noite', () => cmd('close')); return; }
  board.hidden = false;
  board.dataset.status = m.status;
  board.classList.toggle('match-running', m.status === 'running');
  board.classList.toggle('match-paused', m.status === 'paused');
  board.classList.toggle('match-finished', m.status === 'finished');
  $('matchNumber').textContent = `PARTIDA ${d.matches.length}`;
  $('matchTicker').textContent = {
    ready: 'PREPARANDO O INÍCIO',
    running: 'PARTIDA EM ANDAMENTO',
    paused: 'PARTIDA PAUSADA',
    finished: 'PARTIDA ENCERRADA'
  }[m.status];
  $('broadcastStatus').textContent = {
    ready: 'PREPARANDO',
    running: 'AO VIVO',
    paused: 'PAUSADO',
    finished: 'FINAL'
  }[m.status];
  const key = d.id + ':' + d.matches.length;
  if (key === lastKey && lastStatus === 'running' && m.status === 'finished') beep();
  lastKey = key;
  lastStatus = m.status;
  const statusText = ({ready: 'Aguardando início', running: 'Em andamento', paused: 'Pausada', finished: 'Encerrada'})[m.status];
  if ($('state').textContent !== statusText) $('state').textContent = statusText;
  const score = $('score'), controls = $('controls'), events = $('events');
  score.replaceChildren();
  controls.replaceChildren();
  events.replaceChildren();
  const currentScores = m.teams.map(id => m.events.filter(e => e.team === id).length);
  const matchKey = d.id + ':' + d.matches.length;
  if (matchKey !== lastMatchKey) {
    lastMatchKey = matchKey;
    lastScores = currentScores;
  }
  const changedTeam = lastScores ? currentScores.findIndex((score, i) => score > lastScores[i]) : -1;
  for (const [index, id] of m.teams.entries()) {
    const card = el('article', '', score);
    card.className = 'score-team';
    card.dataset.team = id;
    el('span', team(id).name, card);
    const value = el('strong', String(currentScores[index]), card);
    value.className = 'score-value';
    if (csrf && m.status === 'running') {
      const goalButton = btn(card, 'GOL +', () => goal(id));
      goalButton.setAttribute('aria-label', 'Gol para ' + team(id).name);
      goalButton.classList.add('goal-button');
    }
  }
  if (changedTeam >= 0) {
    const card = score.children[changedTeam];
    card.classList.add('score-pop');
    celebrateGoal(team(m.teams[changedTeam]).name, currentScores[changedTeam]);
  }
  lastScores = currentScores;
  if (csrf) {
    if (m.status === 'ready') {
      const control = btn(controls, 'Iniciar partida', () => { unlock(); cmd('start'); });
      control.classList.add('control-start');
    }
    if (m.status === 'running') {
      const control = btn(controls, 'Pausar', () => cmd('pause'));
      control.classList.add('control-pause');
    }
    if (m.status === 'paused') {
      const control = btn(controls, 'Retomar partida', () => { unlock(); cmd('resume'); });
      control.classList.add('control-resume');
    }
    if (['running', 'paused'].includes(m.status)) {
      const control = btn(controls, 'Encerrar partida', () => { if (confirm('Encerrar partida?')) cmd('end'); });
      control.classList.add('control-end');
    }
    if (m.status === 'finished') {
      chooseMatch(controls);
      const close = btn(controls, 'Encerrar noite', () => cmd('close'));
      close.classList.add('control-end');
    }
  }
  m.events.map((e, i) => ({e, i})).reverse().forEach(({e, i}, position) => {
    const row = el('article', '', events);
    row.className = 'event-row';
    row.style.setProperty('--event-delay', `${position * 55}ms`);
    if (position === 0) row.classList.add('event-latest');
    el('span', `${Math.floor(e.second / 60)}:${String(e.second % 60).padStart(2, '0')} • ${team(e.team).name} • ${name(e.author)}${e.own ? ' (contra)' : e.assist ? ' / assistência: ' + name(e.assist) : ''}`, row);
    if (csrf) {
      btn(row, 'Editar', () => goal(e.team, i));
      btn(row, 'Desfazer', () => { if (confirm('Remover lance?')) cmd('undo', {index: i}); });
    }
  });
  tick();
}

function renderSummary() {
  const h = $('history');
  h.replaceChildren();
  if (!d) return;
  const games = d.matches.filter(m => m.status === 'finished');
  if (!games.length) return;
  el('h2', 'Resumo da noite', h);
  const rows = new Map(d.players.map(p => [p.id, {...p, g: 0, a: 0, xp: 0, games: 0, ga: 0, clean: 0}]));
  const lines = ['*FUT-RAIZ | RESUMO DA NOITE*', new Date(d.date).toLocaleDateString('pt-BR', {timeZone: 'America/Manaus'}), '', '*Resultados*'];
  for (const m of games) {
    const [a, b] = m.teams, sa = m.events.filter(e => e.team === a).length, sb = m.events.filter(e => e.team === b).length;
    const line = `${team(a).name} ${sa} × ${sb} ${team(b).name}`;
    lines.push(line);
    el('p', line, h);
    for (const [id, gf, ga] of [[a, sa, sb], [b, sb, sa]]) {
      for (const pid of team(id).players) {
        const r = rows.get(pid);
        r.games++;
        r.ga += ga;
        r.clean += Number(ga === 0);
        r.xp += gf > ga ? 10 : 0;
      }
    }
    for (const e of m.events) {
      if (!e.own) {
        const r = rows.get(e.author);
        r.g++;
        r.xp += 30;
        if (e.assist !== null) {
          const s = rows.get(e.assist);
          s.a++;
          s.xp += 20;
        }
      }
    }
  }
  lines.push('', '*Destaques*');
  for (const [label, k] of [['Artilharia', 'g'], ['Assistências', 'a'], ['Maior XP', 'xp']]) {
    const max = Math.max(0, ...[...rows.values()].map(r => r[k]));
    if (max) lines.push(label + ': ' + [...rows.values()].filter(r => r[k] === max).map(r => r.name).join(', ') + ' — ' + max);
  }
  const keep = [...rows.values()].filter(r => r.position === 'goleiro' && r.games >= 2).sort((a, b) => a.ga / a.games - b.ga / b.games || b.clean - a.clean);
  if (keep.length) {
    const k = keep[0];
    lines.push('Melhor goleiro: ' + keep.filter(r => r.ga / r.games === k.ga / k.games && r.clean === k.clean).map(r => r.name).join(', ') + ' — ' + (k.ga / k.games).toFixed(2) + ' gols/jogo');
  } else lines.push('Melhor goleiro: mínimo de 2 jogos');
  const text = lines.join('\n');
  btn(h, 'Compartilhar no WhatsApp', () => {
    if (pending.length || blocked) { msg('Sincronize antes de compartilhar'); return; }
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener,noreferrer');
  });
}

function exportPending() {
  const blob = new Blob([JSON.stringify({base, pending}, null, 2)], {type: 'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'futraiz-pendencias.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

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

async function syncAuth() {
  try {
    const me = await api('me');
    if (me.csrf !== csrf) { csrf = me.csrf; render(); }
  } catch (e) {
    if (e.status && csrf) { csrf = ''; render(); }
  }
}

(async () => {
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
  btn($('syncTools'), 'Exportar pendências', exportPending);
  btn($('syncTools'), 'Tentar sincronizar', async () => {
    if (busy) return;
    if (refreshPromise) await refreshPromise;
    blocked = false;
    save();
    await syncAuth();
    await refresh();
    report();
  });
  discardBtn = btn($('syncTools'), 'Descartar pendências', async () => {
    if (!pending.length && !blocked) return;
    if (!confirm('Descartar comandos locais pendentes e recarregar do servidor?')) return;
    if (refreshPromise) await refreshPromise;
    pending = [];
    blocked = false;
    save();
    await syncAuth();
    await refresh();
    report();
  });
  report();
  setInterval(tick, 250);
  setInterval(refresh, 2000);
  window.addEventListener('online', async () => { await syncAuth(); await refresh(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncAuth(); });
})();
