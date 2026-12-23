'use strict';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const P = {
  all: '<path d="M4 7h16M4 12h16M4 17h10"/>', down: '<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>', wait: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>', check: '<path d="m5 13 4.5 4.5L19 8"/>', alert: '<path d="M12 8v5m0 3v.01"/><circle cx="12" cy="12" r="9"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 11 5-3v8l-5-3"/>', music: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>', documents: '<path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5m-5 4h5"/>', archives: '<path d="M4 8h16v12H4zM3 4h18v4H3zM10 12h4"/>', programs: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 13l2.5 2L7 17"/>', images: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 18 5-5 4 4 3-3 5 4"/>', torrents: '<path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4m4 0h4"/>', other: '<path d="M7 3h7l4 4v14H7zM14 3v4h4"/>', folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>', chart: '<path d="M5 20v-7m7 7V5m7 15v-10"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/>', search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>', plus: '<path d="M12 5v14M5 12h14"/>', clip: '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 3h6v4H9zM9 12h6m-6 4h4"/>', play: '<path d="M8 5v14l11-7z"/>', pause: '<path d="M8 5v14m8-14v14"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', more: '<g fill="currentColor" stroke="none"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></g>', gauge: '<path d="M4 18a9 9 0 1 1 16 0M12 14l4-5"/>', power: '<path d="M12 4v8M7 6.5a8 8 0 1 0 10 0"/>', retry: '<path d="M19 12a7 7 0 1 1-2-5l2 2m0-5v5h-5"/>', link: '<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1.1-1.1"/>', edit: '<path d="m4 20 1-4L16 5l3 3L8 19z"/>', list: '<path d="M4 6h10M4 12h10M4 18h6m8-12v12m-3-3 3 3 3-3"/>',
};
const icon = (n, s = 18) => `<svg class="i" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || P.folder}</svg>`;
const LOGO = '<svg viewBox="0 0 64 64" width="22" height="22" aria-hidden="true"><path d="M12 27v14a11 11 0 0 0 11 11h18a11 11 0 0 0 11-11V27" fill="none" stroke="#f6f1f0" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 9v26M22.5 26.5 32 36l9.5-9.5" stroke="#e8212e" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function toast(text, { bad, action, run, ms = 5000, tag } = {}) {
  if (tag) $(`.toast[data-tag=${tag}]`)?.remove(); // aynı türden yalnızca sonuncusu kalır
  const el = document.createElement('div'); el.className = 'toast' + (bad ? ' bad' : ''); if (tag) el.dataset.tag = tag;
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="link">${esc(action)}</button>` : ''}<button class="ib" aria-label="${T('Kapat')}">${icon('x', 14)}</button>`;
  const kill = () => el.remove(); const t = setTimeout(kill, ms);
  el.lastElementChild.onclick = kill; if (action) $('.link', el).onclick = () => { clearTimeout(t); kill(); run(); };
  $('#toasts').append(el); while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
}
async function act(p) { try { return await p; } catch (e) { toast(errText(e), { bad: true }); return undefined; } }
const call = (...a) => act(lu.call(...a));

// Pencere açılınca arkası kararır. Windows'un çizdiği küçült, büyüt, kapat köşesini de ana süreç karartır.
new MutationObserver(() => lu.call('dim', $('#layer').childElementCount > 0)).observe($('#layer'), { childList: true });
/** Kip penceresi. body: HTML, foot: düğmeler. close() ile kapanır. */
function modal({ title, body, foot = '', wide, cls = '', onClose, focus }) {
  const back = document.activeElement, el = document.createElement('div'); el.className = 'back';
  el.innerHTML = `<div class="modal ${wide ? 'wide' : ''} ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><h2>${esc(title)}</h2><button class="ib" data-close aria-label="${T('Kapat')}">${icon('x')}</button></header><div class="body">${body}</div>${foot ? `<footer>${foot}</footer>` : ''}</div>`;
  const close = () => { if (!el.isConnected) return; el.remove(); document.removeEventListener('keydown', key, true); onClose && onClose(); if (back && back.isConnected) back.focus(); };
  const key = (e) => {
    if ($('#layer').lastElementChild !== el || $('.menu')) return; // açık menünün tuşları onundur
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    // Kutudayken Enter (metin alanında Ctrl+Enter) asıl düğmeye basar.
    if (e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox'))) { const g = $('footer .go', el); if (g) { e.preventDefault(); e.stopPropagation(); if (!g.disabled) g.click(); } }
    if (e.key === 'Tab') { const f = $$('button,input,select,textarea,a[href]', el).filter((x) => !x.disabled && x.offsetParent); if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
  };
  el.addEventListener('mousedown', (e) => { if (e.target === el) el.dataset.out = '1'; else delete el.dataset.out; });
  el.addEventListener('click', (e) => { if ((e.target === el && el.dataset.out) || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', key, true); $('#layer').append(el);
  (focus ? $(focus, el) : $('input,textarea,select,footer button', el) || $('button', el))?.focus();
  return { el, close };
}
let closeMenu = () => {};
function menu(x, y, items) {
  closeMenu();
  const el = document.createElement('div'); el.className = 'menu'; el.setAttribute('role', 'menu');
  el.innerHTML = items.map((i, n) => (i ? `<button role="menuitem" data-n="${n}" class="${i.danger ? 'danger' : ''}" ${i.off ? 'disabled' : ''}><span>${esc(i.t)}</span>${i.k ? `<kbd>${i.k}</kbd>` : ''}${i.on ? icon('check', 15) : ''}</button>` : '<hr>')).join('');
  document.body.append(el);
  // Üstteki 44 piksele Windows küçült, büyüt, kapat düğmelerini çizer; oraya giren satır onların altında kalır.
  el.style.left = Math.max(6, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px'; el.style.top = Math.max(48, y + el.offsetHeight > innerHeight - 8 ? y - el.offsetHeight : y) + 'px';
  const back = document.activeElement;
  const close = closeMenu = () => { if (!el.isConnected) return; el.remove(); removeEventListener('mousedown', out, true); for (const n of ['blur', 'resize']) removeEventListener(n, close); document.removeEventListener('keydown', key, true); if (back && back.isConnected) back.focus(); };
  const out = (e) => {
    if (el.contains(e.target)) return; close();
    // Menüyü açan düğmeye yeniden basmak yalnızca kapatır; ardından gelen tık onu yeniden açmasın.
    if (back?.tagName === 'BUTTON' && back.contains(e.target)) addEventListener('mouseup', () => { const yut = (x) => x.stopPropagation(); addEventListener('click', yut, { capture: true, once: true }); setTimeout(() => removeEventListener('click', yut, true)); }, { capture: true, once: true });
  };
  // Tuşlar odak nerede olursa olsun menünündür; soluk satıra basmak da odağı kaçırmasın.
  const key = (e) => { e.stopPropagation(); if (['Escape', 'Tab'].includes(e.key)) return close(); const s = { ArrowDown: 1, ArrowUp: -1 }[e.key], b = $$('button:not(:disabled)', el), i = b.indexOf(document.activeElement); if (s && b.length) { e.preventDefault(); b[i < 0 ? (s > 0 ? 0 : b.length - 1) : (i + s + b.length) % b.length].focus(); } };
  addEventListener('mousedown', out, true); for (const n of ['blur', 'resize']) addEventListener(n, close); document.addEventListener('keydown', key, true); el.onmousedown = (e) => e.preventDefault();
  el.onclick = (e) => { const b = e.target.closest('button'); if (b) { close(); items[b.dataset.n].run(); } };
  // Odak fareyi izler: yoksa ilk satırla farenin altındaki satır birlikte seçili görünür, Enter da ötekini çalıştırır.
  el.onmousemove = (e) => e.target.closest('button:not(:disabled)')?.focus({ preventScroll: true });
  $('button:not(:disabled)', el)?.focus();
}
const field = (label, input, hint) => `<label class="f"><span>${T(label)}</span>${input}${hint ? `<small>${T(hint)}</small>` : ''}</label>`;
const opts = (list, v) => list.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('');
const sw = (k, label, v, hint) => `<label class="sw"><span>${T(label)}${hint ? `<small>${T(hint)}</small>` : ''}</span><input type="checkbox" role="switch" data-k="${k}" ${v ? 'checked' : ''}><i></i></label>`;
