// Componentes e utilitários compartilhados por todas as telas do Fut Raiz.
import {LEVELS} from './metrics.js';

export const $ = id => document.getElementById(id);
const ICONS = '/assets/icons.svg';
const TZ = 'America/Manaus';
const ME_KEY = 'futraiz-me';
const THEME_KEY = 'futraiz-theme';

/* ---------- DOM ---------- */
const ATTR_ONLY = new Set(['form', 'list', 'role']); // propriedades somente leitura ou sem reflexo confiável
/** Cria um elemento HTML com atributos e filhos (base de todas as telas, sem framework). */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) setAttr(node, key, value);
  append(node, children);
  return node;
}

function setAttr(node, key, value) {
  if (value === null || value === undefined || value === false) return;
  if (key === 'class') node.className = value;
  else if (key === 'text') node.textContent = value;
  else if (key === 'dataset') Object.assign(node.dataset, value);
  else if (key === 'style') for (const [prop, v] of Object.entries(value)) node.style.setProperty(prop, v);
  else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
  else if (key in node && !key.includes('-') && !ATTR_ONLY.has(key)) node[key] = value;
  else node.setAttribute(key, value === true ? '' : value);
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', ('icon ' + cls).trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `${ICONS}#${name}`);
  svg.append(use);
  return svg;
}

export function button(text, onclick, {variant = '', iconName = '', label = '', type = 'button'} = {}) {
  return h('button', {type, class: `btn ${variant}`.trim(), onclick, 'aria-label': label || null},
    iconName ? icon(iconName) : null, text);
}

export function iconButton(name, label, onclick, cls = '') {
  return h('button', {type: 'button', class: `icon-btn ${cls}`.trim(), 'aria-label': label, title: label, onclick}, icon(name));
}

/* ---------- API e sessão ---------- */
let csrf = '';
let sessionPromise = null;

/** Chamada à API usada pelas telas; erro vira exceção com mensagem pronta para mostrar. */
export async function api(path, {method = 'GET', data} = {}) {
  let response;
  try {
    response = await fetch('/api/' + path, {
      method,
      headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
      body: data === undefined ? undefined : JSON.stringify(data),
      cache: 'no-store'
    });
  } catch {
    throw Object.assign(Error('Não foi possível conectar ao servidor'), {status: 0});
  }
  let payload = null;
  try { payload = await response.json(); } catch { /* resposta sem corpo JSON */ }
  if (!response.ok) {
    const detail = typeof payload?.detail === 'string' ? payload.detail : 'Dados inválidos';
    throw Object.assign(Error(detail), {status: response.status});
  }
  return payload;
}

/** Resolve para true quando há administrador logado. Compartilhado entre shell e página. */
export function session() {
  sessionPromise ??= api('me').then(me => { csrf = me.csrf; return true; }, () => false);
  return sessionPromise;
}

export function clearSession() { csrf = ''; sessionPromise = Promise.resolve(false); }

async function logout() {
  try {
    await api('logout', {method: 'POST'});
    clearSession();
    location.href = '/';
  } catch (e) {
    toast(e.message, 'error');
  }
}

/* ---------- Feedback ---------- */
function toastRegion() {
  let region = document.querySelector('.toasts');
  if (!region) {
    region = h('div', {class: 'toasts', role: 'status', 'aria-live': 'polite'});
    document.body.append(region);
  }
  return region;
}

/** Aviso rápido no canto da tela. */
export function toast(message, type = 'success') {
  const item = h('div', {class: 'toast', dataset: {type}}, icon(type === 'error' ? 'alert' : 'check'), h('span', {text: message}));
  toastRegion().append(item);
  setTimeout(() => {
    item.classList.add('leaving');
    setTimeout(() => item.remove(), 300);
  }, type === 'error' ? 5000 : 3200);
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* sem suporte a vibração */ }
}

export function animateNumber(node, to, duration = 400) {
  const from = Number(node.textContent) || 0;
  if (reducedMotion() || from === to || !Number.isFinite(to)) { node.textContent = String(to); return; }
  const start = performance.now();
  const step = now => {
    const t = Math.min(1, (now - start) / duration);
    node.textContent = String(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- Modal ---------- */
export function openModal({title, body, actions = [], onClose}) {
  const titleId = 'm' + Math.random().toString(36).slice(2);
  const dialog = h('dialog', {class: 'modal', 'aria-labelledby': titleId},
    h('div', {class: 'modal-head'},
      h('h2', {id: titleId, text: title}),
      iconButton('x', 'Fechar', () => dialog.close())),
    h('div', {class: 'modal-body'}, body),
    actions.length ? h('div', {class: 'modal-actions'}, actions) : null);
  dialog.addEventListener('close', () => { dialog.remove(); onClose?.(dialog.returnValue); });
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/** Confirmação acessível que substitui o confirm() nativo. Resolve true se confirmado. */
export function confirmDialog({title, message, confirmText = 'Confirmar', danger = false}) {
  return new Promise(resolve => {
    let confirmed = false;
    const ok = button(confirmText, () => { confirmed = true; dialog.close(); }, {variant: danger ? 'btn-danger' : 'btn-primary'});
    const cancel = button('Cancelar', () => dialog.close(), {variant: 'btn-ghost'});
    const dialog = openModal({title, body: h('p', {text: message}), actions: [cancel, ok], onClose: () => resolve(confirmed)});
    cancel.focus();
  });
}

/* ---------- Estados de carregamento, vazio e erro ---------- */
export function skeleton(count = 4, kind = 'row') {
  return h('div', {class: 'list', 'aria-hidden': 'true'},
    Array.from({length: count}, () => h('div', {class: `skeleton skeleton-${kind}`})));
}

export function stateView({type = 'empty', iconName, title, text, action}) {
  return h('div', {class: `state state-${type}`, role: type === 'error' ? 'alert' : null},
    icon(iconName || (type === 'error' ? 'alert' : 'ball')),
    h('h3', {text: title}),
    text ? h('p', {text}) : null,
    action || null);
}

export function errorView(message, retry) {
  return stateView({type: 'error', title: 'Não foi possível carregar', text: message,
    action: button('Tentar de novo', retry, {variant: 'btn-primary', iconName: 'refresh'})});
}

/* ---------- Jogadores ---------- */
export function levelBadge(name = 'Bronze') {
  const level = LEVELS.find(l => l.name === name) || LEVELS[0];
  return h('span', {class: `badge level level-${level.key}`},
    h('img', {src: `/assets/ranks/${level.key}.svg`, alt: '', width: 16, height: 16, loading: 'lazy', decoding: 'async'}),
    level.name);
}

export function positionBadge(position) {
  const keeper = position === 'goleiro';
  return h('span', {class: 'badge'}, icon(keeper ? 'shield' : 'ball'), keeper ? 'Goleiro' : 'Linha');
}

export function initials(name = '?') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts.at(-1)[0] : '')).toUpperCase();
}

export function avatar(player, size = '') {
  const label = player.nickname || player.name || '?';
  const node = h('span', {class: `avatar ${size ? 'avatar-' + size : ''}`.trim(), 'aria-hidden': 'true',
    style: {'--avatar-hue': String((Number(player.id) * 47) % 360)}});
  node.textContent = initials(label);
  if (/^https:\/\//i.test(player.photo || '')) {
    // A foto cobre as iniciais; se falhar, as iniciais continuam visíveis. A CSP só permite https.
    const img = h('img', {src: player.photo, alt: '', loading: 'lazy', decoding: 'async', width: 96, height: 96});
    img.addEventListener('error', () => img.remove(), {once: true});
    node.append(img);
  }
  return node;
}

export function getMe() {
  try { return Number(localStorage.getItem(ME_KEY)) || null; } catch { return null; }
}

export function setMe(id) {
  try { id ? localStorage.setItem(ME_KEY, String(id)) : localStorage.removeItem(ME_KEY); } catch { /* armazenamento indisponível */ }
}

export const teamColor = index => `var(--team-${(index % 6) + 1})`;
/** Cor do time quando usada como texto ou ícone: o preto (Time 4) troca pela cor do texto. */
export const teamInk = index => `var(--team-${(index % 6) + 1}-ink, ${teamColor(index)})`;

/* ---------- Datas ---------- */
export function fmtDate(iso, options = {day: '2-digit', month: 'short', year: 'numeric'}) {
  return new Date(iso).toLocaleDateString('pt-BR', {timeZone: TZ, ...options});
}

export const fmtClock = seconds => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

/* ---------- Abas acessíveis ---------- */
export function makeTabs(tablist, onChange) {
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  const select = (tab, focus = false) => {
    for (const t of tabs) {
      const active = t === tab;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
    }
    if (focus) tab.focus();
    onChange(tab.dataset.tab);
  };
  tablist.addEventListener('click', e => { const tab = e.target.closest('[role="tab"]'); if (tab) select(tab); });
  tablist.addEventListener('keydown', e => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const moves = {ArrowRight: 1, ArrowLeft: -1, Home: -i, End: tabs.length - 1 - i};
    if (!(e.key in moves)) return;
    e.preventDefault();
    select(tabs[(i + moves[e.key] + tabs.length) % tabs.length], true);
  });
  return select;
}

/* ---------- Tema ---------- */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* sem persistência */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'light' ? '#f6f4fa' : '#0d0b12';
  for (const b of document.querySelectorAll('[data-theme-toggle]')) syncThemeButton(b);
}

function syncThemeButton(b) {
  const light = document.documentElement.dataset.theme === 'light';
  b.replaceChildren(icon(light ? 'moon' : 'sun'));
  b.setAttribute('aria-label', light ? 'Usar tema escuro' : 'Usar tema claro');
  b.title = b.getAttribute('aria-label');
}

export function themeButton() {
  const b = h('button', {type: 'button', class: 'icon-btn', dataset: {themeToggle: ''}});
  b.onclick = () => applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  syncThemeButton(b);
  return b;
}

/* ---------- Shell (navegação) ---------- */
const NAV = [
  {page: 'home', href: '/', label: 'Início', icon: 'home'},
  {page: 'players', href: '/players.html', label: 'Jogadores', icon: 'users'},
  {page: 'live', href: '/live.html', label: 'Ao vivo', icon: 'live'},
  {page: 'rankings', href: '/rankings.html', label: 'Ranking', icon: 'trophy'},
  {page: 'history', href: '/history.html', label: 'Histórico', icon: 'history'}
];

function brand() {
  return h('a', {class: 'brand', href: '/', 'aria-label': 'Fut Raiz, início'},
    h('span', {class: 'brand-mark', 'aria-hidden': 'true', text: 'FR'}),
    h('span', {class: 'brand-name', text: 'Fut Raiz'}));
}

function authAction(admin) {
  if (admin) return iconButton('logout', 'Sair da conta de administrador', logout);
  return h('a', {class: 'icon-btn', href: '/login.html', 'aria-label': 'Entrar como administrador', title: 'Entrar'}, icon('login'));
}

function actions(admin) {
  return h('div', {class: 'shell-actions'}, themeButton(), authAction(admin));
}

/** Monta o cabeçalho e o menu comuns a todas as telas e ativa o app instalável (PWA). */
export function mountShell() {
  const current = document.body.dataset.page;
  const items = NAV.map(item => h('li', {},
    h('a', {class: 'nav-item', href: item.href, 'aria-current': item.page === current ? 'page' : null, dataset: {nav: item.page}},
      icon(item.icon), h('span', {text: item.label}))));
  const topbar = h('header', {class: 'topbar'}, brand(), actions(false));
  const nav = h('nav', {class: 'appnav', 'aria-label': 'Principal'}, brand(), h('ul', {}, items), actions(false));
  document.body.classList.add('has-shell');
  document.body.prepend(h('a', {class: 'skip-link', href: '#main', text: 'Pular para o conteúdo'}), topbar, nav);
  session().then(admin => {
    if (!admin) return;
    for (const box of document.querySelectorAll('.shell-actions')) box.lastElementChild.replaceWith(authAction(true));
  });
  initPWA();
}

/** Mostra um ponto pulsante no item "Ao vivo" quando há partida rolando. */
export function markLive(on) {
  for (const link of document.querySelectorAll('[data-nav="live"]')) {
    link.querySelector('.live-dot')?.remove();
    if (on) link.append(h('span', {class: 'live-dot', 'aria-hidden': 'true'}));
  }
}

/* ---------- PWA ---------- */
function initPWA() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {});
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    for (const b of document.querySelectorAll('[data-install]')) {
      b.hidden = false;
      b.onclick = () => { for (const x of document.querySelectorAll('[data-install]')) x.hidden = true; event.prompt(); };
    }
  });
}

/** Botões "Votar" e "Enviar link da votação" de uma noite com votação aberta. */
export function voteButtons(nightId) {
  const url = `${location.origin}/vote.html?night=${nightId}`;
  return h('div', {class: 'stack'},
    h('a', {class: 'btn btn-primary btn-block', href: url}, icon('crown'), 'Votar no melhor da noite'),
    button('Enviar link da votação', () => shareOnWhatsApp(`*FUT-RAIZ* | Vote no melhor da noite: ${url}`), {variant: 'btn-ghost btn-block', iconName: 'share'}));
}

/** Abre o WhatsApp com o texto pronto para enviar. */
export function shareOnWhatsApp(text) {
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener,noreferrer');
}
