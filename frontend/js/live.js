// Quadra ao vivo. Os módulos ficam em js/live/: estado, regras locais (engine), fila offline (sync),
// montagem da noite (setup), placar (board), diálogos e efeitos.
import {$, mountShell, markLive} from './ui.js';
import {renderMatch, renderQueue, renderSummary, tick} from './live/board.js';
import {keepAwake, resumeWakeLock, setupFullscreen} from './live/effects.js';
import {renderNewNight, renderNightSetup} from './live/setup.js';
import {state, onRender} from './live/state.js';
import {connect, mountSyncTools, refresh, report, syncAuth} from './live/sync.js';

const TICK_MS = 250;
const REFRESH_MS = 2000;

/** Redesenha a quadra conforme a fase: nova noite, montar times ou partida em andamento. */
function render() {
  if (state.editing) return;
  renderSummary();
  const {night} = state;
  const setup = $('setup'), board = $('board'), queue = $('queue');
  setup.replaceChildren();
  queue.replaceChildren();
  const m = night && !night.closed ? night.matches.at(-1) : null;
  const playing = Boolean(m);
  setup.hidden = playing;
  board.hidden = $('eventsCard').hidden = $('expandBoard').hidden = !playing;
  keepAwake(m?.status === 'running');
  markLive(m?.status === 'running');
  if (!night || night.closed) { renderNewNight(setup); return; }
  renderQueue(queue, m);
  if (m) renderMatch(m);
  else renderNightSetup(setup);
}

mountShell();
onRender(render);
$('goalDialog').addEventListener('close', () => { state.editing = false; render(); });
setupFullscreen();
await connect();
mountSyncTools();
report();
setInterval(tick, TICK_MS);
setInterval(refresh, REFRESH_MS);
window.addEventListener('online', async () => { await syncAuth(); await refresh(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  syncAuth();
  resumeWakeLock();
});
