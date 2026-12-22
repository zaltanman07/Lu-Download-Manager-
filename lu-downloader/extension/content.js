'use strict';
// Videonun üzerine gelince sağ üstte indirme düğmesi; tıklayınca kalite seçenekleri.
(() => {
  // Eklenti yenilenince betik açık sayfalara yeniden konur; öncekisi bu olayla kendini kaldırır.
  document.dispatchEvent(new CustomEvent('lu-downloader-yeni'));
  const T = LuDil.T, NS = 'http://www.w3.org/2000/svg', end = new AbortController(), on = (t, f, o) => document.addEventListener(t, f, { signal: end.signal, ...o });
  const CSS = `*{box-sizing:border-box}.w{font:500 13px/1.3 system-ui,sans-serif;color:#f6f1f0;display:flex;flex-direction:column;align-items:flex-end;gap:6px}button{font:inherit;color:inherit;border:0;cursor:pointer;text-align:left}
.b{background:#0d0b0bf0;border-radius:9px;padding:8px 12px 8px 9px;display:flex;gap:8px;align-items:center;font-weight:600;white-space:nowrap}.b:hover{background:#221d1d}button:focus-visible{outline:2px solid #e8212e;outline-offset:-2px}
.m{background:#181515;border:1px solid #352d2d;border-radius:11px;padding:5px;width:min(236px,calc(100vw - 16px));max-height:300px;overflow:auto;box-shadow:0 14px 34px #000a}.m[hidden]{display:none}.m button{display:flex;justify-content:space-between;gap:12px;width:100%;background:none;border-radius:7px;padding:8px 10px}.m button:hover,.m button:focus{background:#332b2b;outline:0}.m small{color:#a09594;font-size:12px;white-space:nowrap}.m p{margin:0;padding:9px 10px;color:#c0b6b5}`;
  const MSG = { drm: 'Bu video DRM korumalı, indirilemez.', login: 'Site giriş istiyor. Bu sitede giriş yapıp tekrar dene.', novideo: 'Burada indirilebilir video bulunamadı.', url: 'Burada indirilebilir video bulunamadı.', timeout: 'Site yanıt vermedi, tekrar dene.', network: 'Site yanıt vermedi, tekrar dene.', dns: 'Site yanıt vermedi, tekrar dene.', http: 'Site bağlantıyı reddetti.', tools: 'Video araçları indirilemedi. İnternet bağlantını denetle.' };
  let host = null, root, btn, menu, current = null, hide, open = false, run = 0, wanted = true;
  chrome.storage.local.get({ video: true }).then((s) => { wanted = s.video; }, () => {});
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const size = (b) => (b > 0 ? (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB') : '');
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } }; // eklenti kaldırılınca ya da yenilenince false
  const ask = async (m) => { try { return await chrome.runtime.sendMessage(m); } catch { return null; } };
  function destroy() { end.abort(); try { chrome.runtime.onMessage.removeListener(tell); } catch {} clearTimeout(hide); if (host) host.remove(); host = null; }
  on('lu-downloader-yeni', destroy);

  // Akış sayfasında (Instagram, X, TikTok…) adres çubuğundaki sayfa değil, videonun kendi gönderisi indirilmeli.
  const POSTS = [
    [/(^|\.)(x|twitter)\.com$/, /^\/\w+\/status\/\d+/], [/(^|\.)instagram\.com$/, /^\/([\w.]+\/)?(p|reel|reels|tv)\/[\w-]{5,}/], [/(^|\.)tiktok\.com$/, /^\/@[^/]+\/video\/\d+/],
    [/(^|\.)facebook\.com$/, /^\/(watch\/?\?(.*&)?v=\d+|reel\/\d+|[^/]+\/videos\/([^/]+\/)?\d+|[^/]+\/posts\/[^/?]+|share\/[vr]\/\w+)/], [/(^|\.)reddit\.com$/, /^\/(r|user)\/[^/]+\/comments\/\w+/],
    [/(^|\.)youtube\.com$/, /^\/(watch\?(.*&)?v=[\w-]{11}|shorts\/[\w-]{11})/], [/(^|\.)dailymotion\.com$/, /^\/video\/\w+/], [/(^|\.)vimeo\.com$/, /^\/\d+/], [/(^|\.)bilibili\.com$/, /^\/video\/\w+/], [/(^|\.)twitch\.tv$/, /^\/(videos\/\d+|[^/]+\/clip\/[\w-]+)/],
  ];
  function post(v) {
    const rule = POSTS.find(([h]) => h.test(location.hostname)); if (!rule) return '';
    const fit = (href) => { try { const u = new URL(href), m = u.hostname === location.hostname && rule[1].exec(u.pathname + u.search), id = m && /^\/watch$/.test(u.pathname) && u.searchParams.get('v'); return m ? u.origin + (id ? '/watch?v=' + id : m[0]) : ''; } catch { return ''; } };
    const here = fit(location.href); if (here) return here;
    for (let n = v, i = 0; n && i < 30; n = n.parentElement || n.getRootNode().host, i++) for (const a of n.querySelectorAll('a[href]')) { const u = fit(a.href); if (u) return u; }
    return '';
  }

  /** Videonun sayfadaki altyazıları. Yalnızca bu sayfada geçerli adresi (blob:) olanın metni okunup gönderilir. */
  async function tracks(v) {
    const out = []; let room = 3e6;
    for (const t of v ? [...v.querySelectorAll('track[src]')].slice(0, 12) : []) {
      if (!/^(subtitles|captions)$/.test(t.kind)) continue;
      const x = { lang: t.srclang, name: t.label }; if (/^https?:/.test(t.src)) { out.push({ ...x, url: t.src }); continue; }
      try { const text = await (await fetch(t.src)).text(); if ((room -= text.length) > 0) out.push({ ...x, text }); } catch {}
    }
    return out;
  }
  const area = (v) => { const b = v.getBoundingClientRect(); return b.width * b.height; };
  const tell = (m, sender, reply) => { if (m.t !== 'tracks') return; tracks([...document.getElementsByTagName('video')].sort((a, b) => area(b) - area(a))[0]).then(reply); return true; }; // araç çubuğundan ya da sağ tıktan istendi
  chrome.runtime.onMessage.addListener(tell);

  function make() {
    host = document.createElement('div'); host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:none';
    const r = host.attachShadow({ mode: 'closed' }); root = r;
    // Biçem bu yolla sayfanın güvenlik kuralına (CSP) takılmaz.
    const css = new CSSStyleSheet(); css.replaceSync(CSS); r.adoptedStyleSheets = [css]; const w = el('div', 'w'); r.append(w);
    btn = el('button', 'b'); const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({ width: 17, height: 17, viewBox: '0 0 64 64', fill: 'none', 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
    for (const [d, c] of [['M12 27v14a11 11 0 0 0 11 11h18a11 11 0 0 0 11-11V27', '#f6f1f0'], ['M32 9v26M22.5 26.5 32 36l9.5-9.5', '#e8212e']]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('stroke', c); svg.append(p); }
    btn.append(svg, T('Videoyu indir')); btn.setAttribute('aria-haspopup', 'menu'); menu = el('div', 'm'); menu.hidden = true; menu.setAttribute('role', 'menu'); w.append(btn, menu);
    btn.addEventListener('click', (e) => { if (!e.isTrusted) return; open ? close() : show(); });
    // Oynatıcı bu tıklamaları görüp videoyu durdurmasın.
    for (const t of ['click', 'mousedown', 'pointerdown', 'mouseup', 'pointerup', 'dblclick', 'keydown', 'keyup', 'touchstart', 'touchend']) host.addEventListener(t, (e) => e.stopPropagation());
    r.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { close(); btn.focus(); }
      const b = [...menu.querySelectorAll('button')], i = b.indexOf(r.activeElement), s = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (s && b.length) { e.preventDefault(); b[(i + s + b.length) % b.length].focus(); }
    });
    document.documentElement.append(host);
  }
  function place() {
    const b = current.getBoundingClientRect(), top = Math.max(8, Math.min(b.top + 10, innerHeight - (open ? 200 : 46)));
    host.style.top = top + 'px'; host.style.right = Math.max(8, document.documentElement.clientWidth - b.right + 10) + 'px'; menu.style.maxHeight = Math.min(300, innerHeight - top - 52) + 'px';
  }
  function close() { open = false; run++; menu.hidden = true; later(1500); }
  function later(ms) { clearTimeout(hide); hide = setTimeout(() => { if (!open && host) host.style.display = 'none'; }, ms); }
  const say = (t) => { menu.replaceChildren(el('p', '', T(t))); };
  async function show() {
    const v = current, my = ++run, what = { src: v && (v.currentSrc || v.src), post: v ? post(v) : '' };
    open = true; clearTimeout(hide); menu.hidden = false; place(); say('Seçenekler alınıyor…');
    let o, n = 0;
    do { o = await ask({ t: 'options', ...what }); if (my !== run) return; if (o && o.setup) say('Video araçları ilk kez hazırlanıyor, bir iki dakika sürebilir…'); } while (o && o.pending && ++n < 12);
    if (!o) return say(alive() ? 'Lu Downloader açık değil. Uygulamayı başlatıp tekrar dene.' : 'Eklenti yenilendi. Sayfayı yenileyip tekrar dene.');
    if (o.error || o.pending) return say(MSG[o.error || 'timeout'] || 'Video okunamadı.');
    const rows = o.file ? [['best', T('Videoyu indir'), size(o.size)]] : o.playlist ? [['more', `${T('Oynatma listesi')} (${o.count} ${T('video')})`, '']]
      : [...(o.heights.length ? o.heights.map((h) => [String(h.height), h.height + 'p', size(h.size)]) : [['best', T('En iyi kalite'), '']]), ['mp3', T('Yalnızca ses (MP3)'), size(o.audioSize)], ['more', T('Diğer seçenekler…'), '']];
    menu.replaceChildren(...rows.map(([q, t, s]) => {
      const b = el('button', '', t); b.setAttribute('role', 'menuitem'); if (s) b.append(el('small', '', s));
      b.addEventListener('click', async (e) => { if (!e.isTrusted) return; say('Gönderiliyor…'); const r = await ask({ t: 'pick', ...what, quality: q, title: o.title, tracks: await tracks(v) }); say(!r ? 'Gönderilemedi. Lu Downloader açık mı?' : r.error ? MSG[r.error] || 'Video okunamadı.' : r.duplicate ? 'Bu video zaten listende.' : 'Lu Downloader’a gönderildi.'); setTimeout(() => { if (my === run) close(); }, 1800); });
      return b;
    }));
    menu.querySelector('button').focus();
  }
  on('mousedown', (e) => {
    if (open && !e.composedPath().includes(host)) close();
    if (e.altKey && e.isTrusted) ask({ t: 'leave' }); // Alt ile tıklanan indirme tarayıcıda kalsın
  }, { capture: true });
  on('scroll', () => { if (host && host.style.display !== 'none') open ? place() : (host.style.display = 'none'); }, { capture: true, passive: true });
  on('mousemove', (e) => {
    if (open || !wanted) return;
    if (!alive()) return destroy();
    if (host && e.composedPath().includes(host)) return clearTimeout(hide);
    // Oynatıcı katmanları videonun üstünü örttüğü için konumla ara.
    const v = [...document.getElementsByTagName('video')].find((x) => { const b = x.getBoundingClientRect(); return b.width > 200 && b.height > 110 && e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom; });
    if (!v) { if (host && current) { current = null; later(500); } return; }
    if (!host) make();
    current = v; host.style.display = 'block'; place(); later(3000);
  }, { passive: true });
})();
