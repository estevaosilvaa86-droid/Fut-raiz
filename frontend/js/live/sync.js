// Fila offline: todo comando do admin é aplicado na tela, guardado no aparelho e enviado em ordem.
// Sem internet, espera; se o servidor recusar, trava e preserva os registros para o admin decidir.
import {$, toast, confirmDialog} from '../ui.js';
import {btn, msg} from './dom.js';
import {localApply} from './engine.js';
import {state, rerender, serverNow} from './state.js';

const STORE = 'futraiz-live-v5';
let discardButton = null;

/** Chamada à API com o token CSRF; erro HTTP vira exceção com o status. */
async function api(path, method = 'GET', data) {
  const r = await fetch('/api/' + path, {
    method,
    headers: {'Content-Type': 'application/json', 'X-CSRF-Token': state.csrf},
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  let j = {};
  try { j = await r.json(); } catch { /* resposta sem JSON */ }
  if (!r.ok) throw Object.assign(Error(typeof j.detail === 'string' ? j.detail : 'Dados inválidos'), {status: r.status});
  return j;
}

const toLocalPlayer = p => ({id: p.id, name: p.nickname, nickname: p.nickname, position: p.position, active: p.active});

function save() {
  localStorage.setItem(STORE, JSON.stringify({
    pending: state.pending,
    base: state.base,
    players: state.players.map(toLocalPlayer),
    offset: state.offset,
    admin: !!state.csrf,
    blocked: state.blocked
  }));
}

/** Adota o estado vindo do servidor e acerta o desvio entre o relógio do aparelho e o do servidor. */
function accept(night) {
  state.night = night;
  if (night) state.offset = night.server_time * 1000 - Date.now();
  rerender();
}

/** Mostra a situação da sincronização: conectado, offline, pendências ou conflito. */
export function report() {
  const {offline, blocked, pending, csrf, base} = state;
  $('syncTools').hidden = !offline && !blocked && !pending.length;
  if (discardButton) discardButton.hidden = !blocked && !pending.length;
  let text = 'Conectado • dados sincronizados';
  if (blocked) {
    text = csrf
      ? 'Conflito na sincronização. Registros locais preservados. Exporte ou descarte antes de continuar.'
      : 'Sessão expirada. Entre como administrador e clique em Tentar sincronizar.';
  } else if (pending.length) {
    text = `Aguardando sincronização • Pendências: ${pending.length}`;
  } else if (offline) {
    text = base ? 'Sem conexão — modo offline' : 'Sem conexão. Abra a quadra com internet para carregar a partida.';
  }
  msg(text, blocked ? 'error' : offline || pending.length ? 'waiting' : 'ok');
}

/** Envia ao servidor, em ordem, os comandos pendentes. */
async function flush() {
  if (!state.pending.length || state.blocked) return;
  try {
    state.csrf = (await api('me')).csrf;
    while (state.pending.length) {
      state.base = await api('live', 'POST', state.pending[0]);
      state.pending.shift();
      save();
    }
    state.offline = false;
    accept(state.base);
    save();
  } catch (e) {
    if (e.status) {
      state.offline = false;
      state.blocked = true;
      if (e.status === 401) state.csrf = '';
      save();
      rerender();
    } else {
      state.offline = true;
    }
  }
  report();
}

/** Executa uma ação do admin. Criar noite e montar times exigem internet; o resto entra na fila. */
export async function cmd(action, payload = {}) {
  if (state.blocked) { report(); return; }
  if (state.busy) return;
  if (state.refreshing) await state.refreshing;
  if (state.blocked) { report(); return; }
  if (state.busy) return;
  state.busy = true;
  try {
    if (['create', 'teams'].includes(action)) {
      if (state.offline || state.pending.length) throw Error('Conecte para criar noite ou times');
      state.base = await api('live', 'POST', {action, version: state.night?.version || 0, payload});
      accept(state.base);
      save();
    } else {
      if (!state.night || !state.csrf) throw Error('Entre como administrador');
      const command = {
        action,
        payload,
        version: state.night.version,
        night_id: state.night.id,
        command_id: crypto.randomUUID(),
        at: serverNow()
      };
      const next = localApply(state.night, command);
      state.pending.push(command);
      try {
        save();
      } catch {
        state.pending.pop();
        throw Error('Não foi possível salvar no dispositivo');
      }
      state.night = next;
      rerender();
      await flush();
    }
    report();
  } catch (e) {
    if (e.status === 401) {
      state.csrf = '';
      rerender();
    }
    msg(e.message);
    toast(e.message, 'error');
  } finally {
    state.busy = false;
  }
}

/** Busca o estado no servidor (ou envia as pendências primeiro). Roda de tempos em tempos. */
export async function refresh() {
  if (state.busy || state.editing) return;
  if (state.refreshing) return state.refreshing;
  state.refreshing = (async () => {
    try {
      if (state.blocked) return;
      if (state.pending.length) { await flush(); return; }
      const x = await api('live');
      const current = state.night;
      state.offline = false;
      state.base = x;
      if (x?.id !== current?.id || x?.version !== current?.version || x?.matches.at(-1)?.status !== current?.matches.at(-1)?.status) {
        accept(x);
      } else if (x) {
        state.offset = x.server_time * 1000 - Date.now();
      }
      save();
      report();
    } catch {
      state.offline = true;
      report();
    } finally {
      state.refreshing = null;
    }
  })();
  return state.refreshing;
}

/** Confere se a sessão de admin ainda vale e mostra ou esconde os controles. */
export async function syncAuth() {
  try {
    const me = await api('me');
    if (me.csrf !== state.csrf) { state.csrf = me.csrf; rerender(); }
  } catch (e) {
    if (e.status && state.csrf) { state.csrf = ''; rerender(); }
  }
}

/** Retoma o que ficou guardado no aparelho (fila e última noite) antes de falar com o servidor. */
function restore() {
  try {
    const cached = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (!cached) return;
    state.base = cached.base || null;
    state.pending = Array.isArray(cached.pending) ? cached.pending : [];
    state.offset = cached.offset || 0;
    state.blocked = Boolean(cached.blocked);
    state.players = (cached.players || []).map(toLocalPlayer);
    state.offline = true;
    if (cached.admin) state.csrf = 'offline';
    if (state.base) {
      state.night = state.pending.reduce(localApply, structuredClone(state.base));
      rerender();
    }
  } catch (e) {
    msg('Cache local inválido: ' + e.message);
  }
}

/** Carga inicial: cache do aparelho, sessão, jogadores e noite atual. */
export async function connect() {
  restore();
  try {
    state.csrf = (await api('me')).csrf;
  } catch (e) {
    if (e.status) {
      state.csrf = '';
      if (state.base) rerender();
    }
  }
  try {
    state.players = await api('players');
    if (state.pending.length) await flush();
    else {
      state.base = await api('live');
      accept(state.base);
      state.offline = false;
      save();
    }
  } catch {
    state.offline = true;
  }
}

/** Baixa os comandos não sincronizados em JSON, para não perder nada num conflito. */
function exportPending() {
  const blob = new Blob([JSON.stringify({base: state.base, pending: state.pending}, null, 2)], {type: 'application/json'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'futraiz-pendencias.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function retry({discard = false} = {}) {
  if (state.refreshing) await state.refreshing;
  if (discard) state.pending = [];
  state.blocked = false;
  save();
  await syncAuth();
  await refresh();
  report();
}

/** Botões de exportar, sincronizar de novo e descartar pendências, visíveis só quando há algo pendente. */
export function mountSyncTools() {
  const tools = $('syncTools');
  btn(tools, 'Exportar pendências', exportPending, {iconName: 'download'});
  btn(tools, 'Tentar sincronizar', () => { if (!state.busy) retry(); }, {variant: 'btn-primary', iconName: 'refresh'});
  discardButton = btn(tools, 'Descartar pendências', async () => {
    if (!state.pending.length && !state.blocked) return;
    const ok = await confirmDialog({
      title: 'Descartar pendências?',
      message: 'Os comandos locais ainda não sincronizados serão apagados e a partida será recarregada do servidor.',
      confirmText: 'Descartar',
      danger: true
    });
    if (ok) retry({discard: true});
  }, {variant: 'btn-danger', iconName: 'trash'});
}
