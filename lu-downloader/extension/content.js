'use strict';
// Videonun üzerine gelince sağ üstte indirme düğmesi; tıklayınca kalite seçenekleri.
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const CSS = `*{box-sizing:border-box}.w{font:500 13px/1.3 system-ui,sans-serif;color:#f6f1f0;display:flex;flex-direction:column;align-items:flex-end;gap:6px}button{font:inherit;color:inherit;border:0;cursor:pointer;text-align:left}
.b{background:#0d0b0bf0;border-radius:9px;padding:8px 12px 8px 9px;display:flex;gap:8px;align-items:center;font-weight:600}.b:hover{background:#221d1d}button:focus-visible{outline:2px solid #e8212e;outline-offset:-2px}
.m{background:#181515;border:1px solid #352d2d;border-radius:11px;padding:5px;width:236px;max-height:300px;overflow:auto;box-shadow:0 14px 34px #000a}.m[hidden]{display:none}.m button{display:flex;justify-content:space-between;gap:12px;width:100%;background:none;border-radius:7px;padding:8px 10px}.m button:hover,.m button:focus{background:#332b2b;outline:0}.m small{color:#a09594;font-size:12px}.m p{margin:0;padding:9px 10px;color:#c0b6b5}`;
  const MSG = { drm: 'Bu video DRM korumalı, indirilemez.', login: 'Site giriş istiyor. Lu Downloader’da Ayarlar > Tarayıcı bölümünden tarayıcını seç.', novideo: 'Burada indirilebilir video bulunamadı.', timeout: 'Site yanıt vermedi, tekrar dene.' };
  let host = null, root, btn, menu, current = null, hide, open = false, run = 0;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const size = (b) => (b > 0 ? (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB') : '');
  const src = () => current && (current.currentSrc || current.src);
  const ask = (m) => chrome.runtime.sendMessage(m).catch(() => null);

  function make() {
    host = document.createElement('div'); host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:none';
    const r = host.attachShadow({ mode: 'closed' }); root = r;
    r.append(el('style', '', CSS)); const w = el('div', 'w'); r.append(w);
    btn = el('button', 'b'); const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({ width: 17, height: 17, viewBox: '0 0 64 64', fill: 'none', 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
    for (const [d, c] of [['M12 27v14a11 11 0 0 0 11 11h18a11 11 0 0 0 11-11V27', '#f6f1f0'], ['M32 9v26M22.5 26.5 32 36l9.5-9.5', '#e8212e']]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('stroke', c); svg.append(p); }
    btn.append(svg, 'Videoyu indir'); btn.setAttribute('aria-haspopup', 'menu'); menu = el('div', 'm'); menu.hidden = true; menu.setAttribute('role', 'menu'); w.append(btn, menu);
    btn.addEventListener('click', (e) => { if (!e.isTrusted) return; open ? close() : show(); });
    // Oynatıcı bu tıklamaları görüp videoyu durdurmasın.
    for (const t of ['click', 'mousedown', 'pointerdown', 'mouseup', 'pointerup', 'dblclick', 'keydown', 'keyup']) host.addEventListener(t, (e) => e.stopPropagation());
    r.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { close(); btn.focus(); }
      const b = [...menu.querySelectorAll('button')], i = b.indexOf(r.activeElement), s = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (s && b.length) { e.preventDefault(); b[(i + s + b.length) % b.length].focus(); }
    });
    document.documentElement.append(host);
  }
  function close() { open = false; run++; menu.hidden = true; }
  const say = (t) => { menu.replaceChildren(el('p', '', t)); };
  async function show() {
    open = true; const my = ++run; menu.hidden = false; say('Seçenekler alınıyor…');
    let o, n = 0;
    do { o = await ask({ t: 'options', src: src() }); if (my !== run) return; if (o && o.setup) say('Video araçları ilk kez hazırlanıyor, bir iki dakika sürebilir…'); } while (o && o.pending && ++n < 12);
    if (!o) return say('Lu Downloader açık değil. Uygulamayı başlatıp tekrar dene.');
    if (o.error || o.pending) return say(MSG[o.error || 'timeout'] || 'Video okunamadı.');
    const rows = o.file ? [['best', 'Videoyu indir', size(o.size)]] : o.playlist ? [['more', `Oynatma listesi (${o.count} video)`, '']]
      : [...(o.heights.length ? o.heights.map((h) => [String(h.height), h.height + 'p', size(h.size)]) : [['best', 'En iyi kalite', '']]), ['mp3', 'Yalnızca ses (MP3)', size(o.audioSize)], ['more', 'Diğer seçenekler…', '']];
    menu.replaceChildren(...rows.map(([q, t, s]) => {
      const b = el('button', '', t); b.setAttribute('role', 'menuitem'); if (s) b.append(el('small', '', s));
      b.addEventListener('click', async (e) => { if (!e.isTrusted) return; say('Gönderiliyor…'); const r = await ask({ t: 'pick', src: src(), quality: q, title: o.title }); say(!r ? 'Gönderilemedi. Lu Downloader açık mı?' : r.duplicate ? 'Bu video zaten listende.' : 'Lu Downloader’a gönderildi.'); setTimeout(() => { if (my === run) close(); }, 1800); });
      return b;
    }));
    menu.querySelector('button').focus();
  }
  document.addEventListener('mousedown', (e) => { if (open && !e.composedPath().includes(host)) close(); }, true);
  document.addEventListener('mousemove', (e) => {
    if (open) return;
    if (host && e.composedPath().includes(host)) return clearTimeout(hide);
    // Oynatıcı katmanları videonun üstünü örttüğü için konumla ara.
    const v = [...document.getElementsByTagName('video')].find((x) => { const b = x.getBoundingClientRect(); return b.width > 200 && b.height > 110 && e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom; });
    const later = (ms) => { clearTimeout(hide); hide = setTimeout(() => { if (!open) host.style.display = 'none'; }, ms); };
    if (!v) { if (host && current) { current = null; later(500); } return; }
    if (!host) make();
    current = v; const b = v.getBoundingClientRect();
    host.style.display = 'block'; host.style.top = Math.max(8, b.top + 10) + 'px'; host.style.right = Math.max(8, document.documentElement.clientWidth - b.right + 10) + 'px';
    later(3000);
  }, { passive: true });
})();
