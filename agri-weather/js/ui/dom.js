// Tiny safe-by-default HTML templating. html`...` escapes every interpolated value unless it is raw() or another html``.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => (v === null || v === undefined ? '' : String(v).replace(/[&<>"']/g, (c) => ESC[c]));

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
const part = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : esc(v));
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Raw(out);
}
export const setHTML = (el, r) => { if (el) el.innerHTML = r instanceof Raw ? r.s : esc(r); };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
/** Event delegation: on(root, 'click', '[data-act]', (ev, target) => ...) */
export function on(root, type, sel, fn) {
  root.addEventListener(type, (ev) => {
    const t = ev.target instanceof Element ? ev.target.closest(sel) : null;
    if (t && root.contains(t)) fn(ev, t);
  });
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
