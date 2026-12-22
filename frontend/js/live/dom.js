import {$, h, icon} from '../ui.js';

export function el(tag, text, parent, cls) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  if (parent) parent.append(e);
  return e;
}

export function btn(parent, text, fn, {variant = 'btn-ghost', iconName = ''} = {}) {
  const b = el('button', '', parent, `btn ${variant}`);
  b.type = 'button';
  if (iconName) b.append(icon(iconName));
  b.append(text);
  b.onclick = fn;
  return b;
}

export function iconBtn(parent, name, label, fn, cls = '') {
  const b = h('button', {type: 'button', class: `icon-btn ${cls}`.trim(), 'aria-label': label, title: label, onclick: fn}, icon(name));
  parent.append(b);
  return b;
}

export function cardHead(parent, title, extra) {
  const head = el('div', '', parent, 'card-head');
  el('h2', title, head);
  if (extra) head.append(extra);
  return head;
}

/** Faixa de situação no topo da quadra (conexão, pendências, erros). */
export function msg(text, kind = 'error') {
  const notice = $('notice');
  notice.dataset.state = kind;
  if (notice.textContent !== text) notice.textContent = text;
}

export function select(parent, label, options, value) {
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
export function choiceGroup(parent, legend, options, value, {group, segmented = false, fallbackFirst = false} = {}) {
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
