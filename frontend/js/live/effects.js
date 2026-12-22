// Efeitos da quadra: comemoração do gol, apito do fim, tela sempre acesa e placar em tela cheia.
import {$, vibrate, reducedMotion} from '../ui.js';
import {el} from './dom.js';

let goalTimer = null;
let audio = null;
let wakeLock = null, wakeWanted = false, wakeBusy = false;

export function celebrateGoal(teamName, score, color) {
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
  void overlay.offsetWidth;  // reinicia a animação mesmo com dois gols seguidos
  overlay.classList.add('is-visible');
  vibrate([80, 40, 160]);
  clearTimeout(goalTimer);
  goalTimer = setTimeout(() => overlay.classList.remove('is-visible'), 1500);
}

/** Mantém a tela acesa enquanto a partida estiver rolando (Wake Lock API, quando suportada). */
export async function keepAwake(on) {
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

/** O navegador solta a trava ao trocar de aba; ao voltar, pede de novo se ainda for preciso. */
export const resumeWakeLock = () => keepAwake(wakeWanted);

/** O áudio só pode começar depois de um toque do usuário; chamado ao iniciar ou retomar a partida. */
export function unlockAudio() {
  try {
    audio ??= new AudioContext();
    audio.resume();
  } catch { /* áudio indisponível */ }
  keepAwake(true);
}

export function whistle() {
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

export function setupFullscreen() {
  const toggle = $('expandBoard');
  const label = toggle.querySelector('span');
  const expanded = () => document.body.classList.contains('expanded');
  function expand(active) {
    document.body.classList.toggle('expanded', active);
    toggle.setAttribute('aria-pressed', String(active));
    label.textContent = active ? 'Sair da tela cheia' : 'Tela cheia';
    toggle.querySelector('use').setAttribute('href', `/assets/icons.svg#${active ? 'shrink' : 'expand'}`);
    if (active) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  toggle.onclick = () => expand(!expanded());
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && expanded() && !$('goalDialog').open) {
      expand(false);
      toggle.focus();
    }
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && expanded()) expand(false);
  });
  new MutationObserver(() => { if ($('board').hidden && expanded()) expand(false); })
    .observe($('board'), {attributes: true, attributeFilter: ['hidden']});
}
