// Tiny DOM helpers (no framework).

// h('div.card.big', { onclick, style: {...}, dataset: {...} }, child, 'text', [more])
export function h(spec, props, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function mount(el, ...children) {
  clear(el);
  append(el, children);
  return el;
}

// Waits for one of the given elements to be clicked; resolves with its value
export function once(target, event = 'click') {
  return new Promise((resolve) => target.addEventListener(event, resolve, { once: true }));
}

// A <div> holding an inline SVG drawing. `body` is SVG markup in the given viewBox.
// fit: 'none' stretches to the box, anything else keeps the aspect ratio (xMidYMid meet).
export function svg(viewBox, body, cls = '', fit = 'none') {
  const el = document.createElement('div');
  if (cls) el.className = cls;
  el.innerHTML = `<svg viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="${fit === 'none' ? 'none' : 'xMidYMid meet'}" width="100%" height="100%">${body}</svg>`;
  return el;
}

export function cssEscape(s) {
  return String(s).replace(/[^\w-]/g, '_');
}
