// Promise-based modal dialogs (confirm / prompt / info) rendered into #overlay. Focus is trapped by Tab handling and restored on close.
import { html, setHTML, $ } from './dom.js';

function open(inner, { onKey } = {}) {
  const host = $('#overlay');
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  wrap.setAttribute('data-dialog', '');
  host.appendChild(wrap);
  setHTML(wrap, inner);
  const modal = wrap.querySelector('.modal');
  const focusables = () => [...modal.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((e) => !e.disabled);
  const close = () => { wrap.remove(); if (prev && prev.focus) prev.focus(); };
  wrap.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab') {
      const f = focusables(); if (!f.length) return;
      const first = f[0]; const last = f[f.length - 1];
      if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    }
    if (onKey) onKey(ev);
  });
  const f = focusables();
  (modal.querySelector('[data-autofocus]') || f[f.length - 1] || modal).focus();
  return { wrap, modal, close };
}

export function confirmDialog(title, body, { ok = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const d = open(html`<div class="scrim" data-x="cancel"></div><div class="modal" role="alertdialog" aria-modal="true" aria-label="${title}">
      <div class="mh">${title}</div><div class="mb">${body}</div>
      <div class="mf"><button class="btn" data-x="cancel">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-x="ok" data-autofocus>${ok}</button></div></div>`,
    { onKey: (ev) => { if (ev.key === 'Escape') { d.close(); resolve(false); } } });
    d.wrap.addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-x]'); if (!t) return;
      d.close(); resolve(t.dataset.x === 'ok');
    });
  });
}

export function promptDialog(title, label, value = '', { ok = 'Save', placeholder = '' } = {}) {
  return new Promise((resolve) => {
    const d = open(html`<div class="scrim" data-x="cancel"></div><div class="modal" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="mh">${title}</div><div class="mb"><label class="lbl" for="pd-in">${label}</label>
      <input id="pd-in" class="inp" style="margin-top:6px;font-family:var(--font-ui)" maxlength="200" value="${value}" placeholder="${placeholder}" data-autofocus></div>
      <div class="mf"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="ok">${ok}</button></div></div>`,
    { onKey: (ev) => {
      if (ev.key === 'Escape') { d.close(); resolve(null); }
      if (ev.key === 'Enter') { const v = d.modal.querySelector('#pd-in').value; d.close(); resolve(v); }
    } });
    d.wrap.addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-x]'); if (!t) return;
      const v = d.modal.querySelector('#pd-in').value;
      d.close(); resolve(t.dataset.x === 'ok' ? v : null);
    });
  });
}

export function infoDialog(title, body) {
  return new Promise((resolve) => {
    const d = open(html`<div class="scrim" data-x="x"></div><div class="modal" role="dialog" aria-modal="true" aria-label="${title}" style="top:8%">
      <div class="mh">${title}</div><div class="mb" style="max-height:68vh;overflow:auto">${body}</div>
      <div class="mf"><button class="btn primary" data-x="x" data-autofocus>Close</button></div></div>`,
    { onKey: (ev) => { if (ev.key === 'Escape') { d.close(); resolve(); } } });
    d.wrap.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]')) { d.close(); resolve(); } });
  });
}

export function toast(msg, level = null, ms = 4500) {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast${level !== null ? ` lv${level}` : ''}`;
  el.textContent = msg;
  host.appendChild(el);
  while (host.children.length > 4) host.firstChild.remove();
  setTimeout(() => el.remove(), ms);
}
