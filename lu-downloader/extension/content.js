'use strict';
// Videonun üzerine gelince sağ üstte indirme düğmesi; tıklayınca kalite seçenekleri.
(() => {
  // Eklenti yenilenince betik açık sayfalara yeniden konur; öncekisi bu olayla kendini kaldırır.
  document.dispatchEvent(new CustomEvent('lu-downloader-yeni'));
  const T = LuDil.T, NS = 'http://www.w3.org/2000/svg', end = new AbortController(), ears = [];
  // Dinleyiciler pencerenin yakalama evresinde durur: sayfanınkilerden önce çalışırlar.
  const on = (types, f) => { for (const t of types.split(' ')) ears.push([t, f]); };
  const listen = () => { for (const [t, f] of ears) window.addEventListener(t, f, { capture: true, signal: end.signal }); };
  const CSS = `*{box-sizing:border-box}:host::backdrop{display:none!important}.w{position:absolute;pointer-events:auto;font:500 13px/1.3 system-ui,sans-serif;color:#f6f1f0;display:flex;flex-direction:column;align-items:flex-end;gap:6px}button{font:inherit;color:inherit;border:0;cursor:pointer;text-align:left}
.b{background:#0d0b0bf0;border-radius:9px;padding:8px 12px 8px 9px;display:flex;gap:8px;align-items:center;font-weight:600;white-space:nowrap}.b:hover{background:#221d1d}button:focus-visible{outline:2px solid #e8212e;outline-offset:-2px}
.m{background:#181515;border:1px solid #352d2d;border-radius:11px;padding:5px;width:min(236px,calc(100vw - 16px));max-height:420px;overflow:auto;overscroll-behavior:contain;color-scheme:dark;scrollbar-width:thin;scrollbar-color:#4d4242 transparent;box-shadow:0 14px 34px #000a}.m[hidden]{display:none}.m button{display:flex;justify-content:space-between;gap:12px;width:100%;background:none;border-radius:7px;padding:8px 10px}.m button:hover,.m button:focus{background:#332b2b;outline:0}.m small{color:#a09594;font-size:12px;white-space:nowrap}.m p{margin:0;padding:9px 10px;color:#c0b6b5}`;
  const MSG = { drm: 'Bu video DRM korumalı, indirilemez.', login: 'Site giriş istiyor. Bu sitede giriş yapıp tekrar dene.', novideo: 'Burada indirilebilir video bulunamadı.', url: 'Burada indirilebilir video bulunamadı.', timeout: 'Site yanıt vermedi, tekrar dene.', network: 'Site yanıt vermedi, tekrar dene.', dns: 'Site yanıt vermedi, tekrar dene.', http: 'Site bağlantıyı reddetti.', tools: 'Video araçları indirilemedi. İnternet bağlantını denetle.', toolrun: 'Video aracı çalıştırılamadı, antivirüs engelliyor olabilir.', tempfull: 'Bilgisayarının C: diskinde yer kalmamış.', blocked: 'Güvenlik duvarı Lu Downloader’ın internete çıkışını engelliyor.' };
  let host = null, root, box, btn, menu, current = null, last = {}, shown = false, open = false, waiting = false, wanted = null, run = 0, hide, tick, x = 0, y = 0, over = false, away = false, seen = null, view = null;
  // Ayar okunana dek düğme çıkmaz; fare o arada videonun üstüne gelmişse okununca çıkar.
  chrome.storage.local.get({ video: true }).then((s) => { wanted ??= s.video !== false; if (wanted && x + y) look(); }, () => { wanted ??= true; });
  const changed = (c) => { if (c.video) wanted = c.video.newValue !== false; if (c.lang) LuDil.lang = c.lang.newValue; if (!open && (c.lang || !wanted)) { vanish(); host = null; } };
  chrome.storage.onChanged.addListener(changed);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const size = (b) => (b > 0 ? (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB') : '');
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } }; // eklenti kaldırılınca ya da yenilenince false
  const ask = async (m) => { try { return await chrome.runtime.sendMessage(m); } catch { return null; } };
  const watch = new MutationObserver(listen); watch.observe(document, { childList: true }); // document.open() sayfayı baştan yazar, dinleyicileri siler
  function destroy() { end.abort(); watch.disconnect(); io.disconnect(); try { chrome.runtime.onMessage.removeListener(tell); chrome.storage.onChanged.removeListener(changed); } catch {} vanish(); host = null; }
  on('lu-downloader-yeni', destroy);
  // Adresi kendi içinden değişen sayfada (yeni bölüm) öncekinin yayını yeni videoya verilmesin. Yalnızca #yer ya da yerinde "?t=12" değişirse video aynıdır.
  const place = () => [location.pathname, location.search + (/^#[!/]/.test(location.hash) ? location.hash : '')]; let here = place();
  window.navigation?.addEventListener('currententrychange', (e) => { const was = here; here = place(); if (was[0] !== here[0] || (was[1] !== here[1] && e.navigationType !== 'replace')) LuDil.moved = Date.now() - 1000; }, { signal: end.signal });

  const up = (n) => n.parentElement || n.getRootNode().host || null, shadow = (e) => { try { return e instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(e) : null; } catch { return e.shadowRoot; } };
  /** Sayfadaki bütün videolar, gölge ağaçlarının (kapalı olanların da) içindekiler de. */
  const videos = (r = document) => [...r.querySelectorAll('video'), ...[...r.querySelectorAll('*')].flatMap((e) => { const s = shadow(e); return s ? videos(s) : []; })];
  LuDil.videos = videos;
  const area = (v) => { const b = v.getBoundingClientRect(); return b.width * b.height; }, inside = (n, a) => { for (; n; n = up(n)) if (n === a) return true; return false; };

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
  const tell = (m, sender, reply) => { if (m.t !== 'tracks') return; tracks(videos().sort((a, b) => area(b) - area(a))[0]).then(reply); return true; }; // araç çubuğundan ya da sağ tıktan istendi
  chrome.runtime.onMessage.addListener(tell);

  /** Noktadaki video. Oynatıcı katmanları videonun üstünü örttüğü için konumla aranır. */
  function under() {
    const all = new Set(), roots = new Set(), stack = [], can = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    (function walk(r) { roots.add(r); for (const e of r.elementsFromPoint(x, y)) { stack.push(e); const s = shadow(e); if (s && !roots.has(s)) walk(s); } for (const v of r.querySelectorAll('video')) all.add(v); })(document);
    // Kapalı duran pencerenin içindeki video sayılmaz. Yalnızca kendisi saydam olan sayılır: ilk karesi gelene dek oynatıcı onu saydam tutar.
    const visible = (v) => can(v) || (getComputedStyle(v).opacity === '0' && up(v) && can(up(v)));
    // Sayfanın sabit konumlu ve dolgulu penceresi videonun üstüne açılmış olabilir. Oynatıcının katmanları ve saydam örtüler sayılmaz.
    const solid = (e) => { const s = getComputedStyle(e), c = /(?:^rgba.*,|\/) ?([\d.]+)\)$/.exec(s.backgroundColor); return s.backgroundImage !== 'none' || e.localName === 'img' || (c ? +c[1] >= 0.4 : true); };
    const covered = (v) => {
      if (!stack.includes(v)) { const m = stack[0] && stack[0].closest(':modal'); return !!m && !inside(v, m); }
      for (const e of stack) { if (e === v) return false; if (!inside(v, e) && solid(e)) for (let n = e; n && !inside(v, n); n = up(n)) if (getComputedStyle(n).position === 'fixed') return true; }
      return false;
    };
    // Üst üste duranlardan arka plandaki değil küçüğü; boyları aynıysa reklam değil uzun olanı.
    const has = (v) => !!(v.currentSrc || v.src || v.srcObject || v.readyState), better = (a, b) => { const r = area(a) / area(b); return r > 1.5 || r < 0.66 ? r > 1 : has(a) !== has(b) ? has(b) : b.duration > a.duration; };
    let best = null; for (const v of all) { const b = v.getBoundingClientRect(); if (b.width > 200 && b.height > 110 && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom && visible(v) && !covered(v) && (!best || better(best, v))) best = v; }
    return best;
  }
  /** Kip penceresi ve tam ekran, dışında kalan her şeyi tıklanamaz yapar; açılır pencere (popover) dışına tıklanınca kapanır: düğme onların içine konur. Tam ekran olan videonun kendisiyse içine bir şey konamaz. */
  const home = (v) => { for (let n = v; n; n = up(n)) if (n.matches(':modal,:popover-open')) return n === v ? null : shadow(n) || n; return document.documentElement; };
  // Videonun gerçekten görünen parçası: kaydırılan kutu ve yarısı ekran dışında kalan çerçeve hesaba katılır.
  const io = new IntersectionObserver((l) => {
    for (const { target, intersectionRect: b } of l) {
      if (target === host) view = b; else if (target !== current || (over && !b.width)) continue; // önizleme, fare düğmeye geçince kapanır; düğme kalmalı
      else if (open || over || (b.width >= 120 && b.height >= 40 && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)) { seen = b; appear(); } else return vanish(); // fare kırpılmış, görünmeyen yerin üstünde
    }
    put();
  });
  const follow = () => { io.disconnect(); io.observe(current); if (shown) io.observe(host); };

  function make() {
    // En üst katmanda (popover) durur: sayfanın z-index'i, dönüştürmesi, kırpması ve biçemi onu etkilemez.
    host = document.createElement('div'); host.popover = 'manual'; host.style.cssText = Object.entries({ all: 'initial', position: 'fixed', inset: 0, display: 'block', 'pointer-events': 'none', direction: 'ltr', 'z-index': 2147483647 }).map(([k, v]) => `${k}:${v}!important`).join(';');
    const r = host.attachShadow({ mode: 'closed' }); root = r;
    // Biçem bu yolla sayfanın güvenlik kuralına (CSP) takılmaz.
    const css = new CSSStyleSheet(); css.replaceSync(CSS); r.adoptedStyleSheets = [css]; box = el('div', 'w'); r.append(box);
    btn = el('button', 'b'); const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({ width: 17, height: 17, viewBox: '0 0 64 64', fill: 'none', 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
    for (const [d, c] of [['M12 27v14a11 11 0 0 0 11 11h18a11 11 0 0 0 11-11V27', '#f6f1f0'], ['M32 9v26M22.5 26.5 32 36l9.5-9.5', '#e8212e']]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('stroke', c); svg.append(p); }
    btn.append(svg, T('Videoyu indir')); btn.setAttribute('aria-haspopup', 'menu'); menu = el('div', 'm'); menu.hidden = true; menu.setAttribute('role', 'menu'); box.append(btn, menu); btn.run = () => (open ? close() : show());
  }
  function appear() {
    const at = home(current); if (shown && host.parentNode === at) return;
    if (shown) host.remove(); if (!at) return vanish(); if (!host) make();
    box.style.visibility = 'hidden'; at.append(host); host.style.setProperty('zoom', 1 / ((at.host || at).currentCSSZoom || 1), 'important'); host.showPopover(); shown = true; io.observe(host); later(3000);
  }
  function vanish() { clearTimeout(hide); io.disconnect(); if (host) host.remove(); shown = open = over = false; if (menu) menu.hidden = true; seen = view = null; }
  function put() {
    if (!shown || !seen || !view) return;
    const w = host.clientWidth, top = Math.max(view.top + 8, Math.min(seen.top + 10, view.bottom - (open ? 200 : 46)));
    menu.style.maxHeight = Math.min(420, view.bottom - top - 52) + 'px'; box.style.top = top + 'px';
    box.style.right = Math.min(Math.max(8 + w - view.right, w - seen.right + 10), w - view.left - box.offsetWidth - 8) + 'px'; box.style.visibility = 'visible';
  }
  function close() { open = false; run++; menu.hidden = true; later(1500); }
  function later(ms) { clearTimeout(hide); hide = setTimeout(() => { if (!open) vanish(); }, ms); }
  const say = (t) => { menu.replaceChildren(el('p', '', T(t))); };
  const about = (v) => ({ src: v.currentSrc || v.src, post: post(v), dur: Math.min(v.duration, 1e9), on: v.readyState > 0 }); // sonsuz süre iletide taşınamaz
  async function show() {
    // Fare düğmeye gelince kapanan önizlemenin bilgisi, üstündeyken alınandır.
    const v = current, my = ++run, what = { ...(v.isConnected && area(v) ? about(v) : last), other: videos().some((o) => o !== v && o.readyState && !/^https?:/.test(o.currentSrc)) };
    open = waiting = true; clearTimeout(hide); menu.hidden = false; say('Seçenekler alınıyor…'); put();
    let o, n = 0;
    do { o = await ask({ t: 'options', ...what, next: !!o?.next }); if (my !== run) return; if (o && o.setup) say('Video araçları ilk kez hazırlanıyor, bir iki dakika sürebilir…'); } while (o && o.pending && ++n < 12);
    waiting = false;
    if (!o) return say(alive() ? 'Lu Downloader açık değil. Uygulamayı başlatıp tekrar dene.' : 'Eklenti yenilendi. Sayfayı yenileyip tekrar dene.');
    if (o.error || o.pending) return say(MSG[o.error || 'timeout'] || 'Video okunamadı.');
    const rows = o.file ? [['best', T('Videoyu indir'), size(o.size)]] : o.playlist ? [['more', `${T('Oynatma listesi')} (${o.count} ${T('video')})`, '']]
      : [...(o.heights.length ? o.heights.map((h) => [String(h.height), h.height + 'p', size(h.size)]) : [['best', T('En iyi kalite'), '']]), ...(o.silent ? [] : [['mp3', T('Yalnızca ses (MP3)'), size(o.audioSize)]]), ['more', T('Diğer seçenekler…'), '']];
    menu.replaceChildren(...rows.map(([q, t, s]) => {
      const b = el('button', '', t); b.setAttribute('role', 'menuitem'); if (s) b.append(el('small', '', s));
      b.run = async () => { say('Gönderiliyor…'); const r = await ask({ t: 'pick', ...what, url: o.url, quality: q, title: o.title, tracks: await tracks(v) }); say(!r ? 'Gönderilemedi. Lu Downloader açık mı?' : r.error ? MSG[r.error] || 'Video okunamadı.' : r.duplicate ? 'Bu video zaten listende.' : 'Lu Downloader’a gönderildi.'); setTimeout(() => { if (my === run) close(); }, 1800); };
      return b;
    }));
    menu.querySelector('button').focus();
  }

  /** Düğmedeki olayları sayfa hiç görmez: oynatıcı videoyu durdurmasın, "dışına tıklayınca kapan" diyen pencere kapanmasın, odağı içinde tutan pencere tıklamayı yutmasın. */
  const mine = (e) => { if (!shown || !e.composedPath().includes(host)) return false; e.stopImmediatePropagation(); return true; };
  on('pointerdown pointerup mouseup auxclick dblclick contextmenu touchstart touchend wheel keypress keyup focus focusin focusout', mine);
  on('click', (e) => { if (!mine(e) || !e.isTrusted) return; const b = e.detail ? root.elementFromPoint(e.clientX, e.clientY)?.closest('button') : root.activeElement; if (b?.run) b.run(); }); // ekran okuyucunun tıklaması yer bildirmez
  on('keydown', (e) => {
    if (!mine(e) || !e.isTrusted) return;
    const b = [...menu.querySelectorAll('button')], at = root.activeElement, s = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') { close(); btn.focus(); } else if (s && b.length) b[(b.indexOf(at) + s + b.length) % b.length].focus(); else if (/^(Enter| )$/.test(e.key) && at?.run) { if (!e.repeat) at.run(); } else return;
    e.preventDefault();
  });
  on('mousedown', (e) => {
    if (mine(e)) return; if (open) close();
    if (e.altKey && e.isTrusted) ask({ t: 'leave' }); // Alt ile tıklanan indirme tarayıcıda kalsın
  });
  // Başka çerçeveye tıklandı. Seçenekler beklenirken başka pencereye geçmek menüyü kapatmasın.
  on('blur', (e) => { if (e.target !== window) mine(e); else if (open) setTimeout(() => { if (open && (document.activeElement?.localName === 'iframe' || (window !== top && !waiting))) close(); }); });
  on('scroll', (e) => { if (shown && (e.target === document || inside(current, e.target))) open ? follow() : vanish(); });
  on('resize fullscreenchange', () => { if (shown) open ? follow() : vanish(); });
  on('mousemove', (e) => {
    if (open || wanted === false) return;
    if (!alive()) return destroy();
    over = shown && e.composedPath().includes(host); if (over) { clearTimeout(tick); tick = 0; return clearTimeout(hide); }
    x = e.clientX; y = e.clientY; if (wanted) tick ||= setTimeout(look, 60);
  });
  function look() {
    tick = 0; if (open) return; const v = under();
    if (!v) { if (shown && !away) { away = true; later(500); } return; }
    away = false; if (v !== current || !shown) last = about(v);
    current = v; follow(); if (shown) later(3000);
  }
  listen();
})();
