'use strict';
const S = { items: new Map(), sel: new Set(), view: 'all', q: '', sort: { k: 'order', d: -1 }, meta: null, history: [], speed: 0, active: 0, anchor: null, cur: null, at: 0 };
const ROW = 60, rows = new Map();
let shown = [], countModal = null, pressed = null, first = null;

const VIEWS = { all: () => true, active: (i) => ['downloading', 'verifying'].includes(i.status), waiting: (i) => ['queued', 'paused'].includes(i.status), done: (i) => i.status === 'completed', failed: (i) => i.status === 'error' };
const test = (v) => VIEWS[v] || (v.startsWith('c:') ? (i) => i.category === v.slice(2) : (i) => i.queue === v.slice(2) && i.status !== 'completed');
const pct = (i) => (i.status === 'completed' ? 1 : i.size > 0 ? Math.min(1, i.downloaded / i.size) : 0);
const eta = (i) => (i.status === 'downloading' && i.speed > 0 && i.size > 0 ? (i.size - i.downloaded) / i.speed : NaN);

/** Canlı yayın kaydı duraklatılmaz, bitirilir. */
const taping = (i) => i.onair && i.status === 'downloading';
/** Bağlantısı ölmüş olabilir mi? O zaman satırda yeni bağlantı düğmesi de çıkar. */
const dead = (i) => i.status === 'error' && i.kind !== 'torrent' && ((i.error.code === 'http' && [401, 403, 404, 410].includes(i.error.status)) || ['webpage', 'differs', 'dns'].includes(i.error.code));

function statusText(i) {
  if (i.status === 'error') return errText(i.error);
  if (i.phase === 'extracting') return T('Arşiv açılıyor'); if (i.phase === 'moving') return T('Taşınıyor');
  if (i.status === 'completed') return T('Tamamlandı');
  if (i.status === 'verifying') return T('Doğrulanıyor');
  if (i.status === 'paused') return T('Duraklatıldı');
  if (i.status === 'queued') return i.behind ? T('Site ikinci indirmeye izin vermedi, öteki bitince başlar') : i.retryAt > Date.now() ? S.meta.offline && ['network', 'dns', 'timeout'].includes(i.error?.code) ? T('İnternet yok, gelince kendiliğinden sürer') : [errText(i.error), T('Yeniden denenecek')].filter(Boolean).join(' · ') : (S.meta.queues.find((q) => q.id === i.queue) || {}).active === false ? T('Kuyruk durdu') : T('Sırada');
  if (i.phase === 'merging') return T('Birleştiriliyor'); if (i.phase === 'metadata') return T('Eşler aranıyor'); if (i.phase === 'checking') return T('Doğrulanıyor');
  return T(i.onair ? 'Canlı yayın kaydediliyor' : 'İndiriliyor');
}

function renderShell() {
  document.documentElement.lang = LANG; document.body.classList.toggle('mac', lu.platform === 'darwin');
  rows.clear();
  $('#app').innerHTML = `<div class="top">${LOGO}<span>Lu Downloader</span></div><nav class="rail"></nav>
  <main><div class="bar"><button class="btn red" data-a="add">${icon('plus', 17)}${T('Yeni indirme')}</button><button class="btn" data-a="clip" title="Ctrl+Shift+V">${icon('clip', 17)}${T('Panodan indir')}</button><label class="search">${icon('search', 17)}<input type="search" id="q" placeholder="${T('Ara')}" aria-label="${T('Ara')}" value="${esc(S.q)}"></label><button class="ib" data-a="resumeAll" title="${T('Tümünü sürdür')}" aria-label="${T('Tümünü sürdür')}">${icon('play')}</button><button class="ib" data-a="pauseAll" title="${T('Tümünü duraklat')}" aria-label="${T('Tümünü duraklat')}">${icon('pause')}</button><button class="ib" data-a="more" title="${T('Diğer')}" aria-label="${T('Diğer')}">${icon('more')}</button></div>
  <div class="cols"></div><div class="list" tabindex="0" role="listbox" aria-multiselectable="true" aria-label="Lu Downloader"><div class="pad"></div></div></main><section class="det" hidden></section><div class="stat"></div>`;
  $('#q').oninput = (e) => { S.q = e.target.value; $('.list').scrollTop = 0; draw2(); };
  $('.list').onscroll = drawRows;
  renderRail(); renderCols(); renderStat(); draw2();
}
function renderRail() {
  if (/^[cq]:/.test(S.view) && ![...S.meta.categories.map((x) => 'c:' + x.id), ...S.meta.queues.map((x) => 'q:' + x.id)].includes(S.view)) return setView('all'); // bakılan kategori ya da kuyruk silinmiş
  const n = {}, c = {}, q = {}, num = [];
  for (const i of S.items.values()) { for (const v in VIEWS) if (VIEWS[v](i)) n[v] = (n[v] || 0) + 1; c[i.category] = (c[i.category] || 0) + 1; if (i.status !== 'completed') q[i.queue] = (q[i.queue] || 0) + 1; }
  const b = (v, ic, t, k, off) => num.push(k || '') && `<button class="nav ${S.view === v ? 'on' : ''} ${off ? 'off' : ''}" data-v="${esc(v)}" ${S.view === v ? 'aria-current="page"' : ''} ${off ? `title="${T('Kuyruk durdu')}"` : ''}>${icon(ic)}<span>${esc(T(t))}</span><em></em></button>`;
  const html = '<div>' + b('all', 'all', 'Tümü', n.all) + b('active', 'down', 'İndiriliyor', n.active) + b('waiting', 'wait', 'Bekleyen', n.waiting) + b('done', 'check', 'Tamamlanan', n.done) + b('failed', 'alert', 'Hatalı', n.failed)
    + `<h3>${T('Kategoriler')}</h3>` + S.meta.categories.map((x) => b('c:' + x.id, x.id in P ? x.id : 'folder', x.name, c[x.id])).join('')
    + `<h3>${T('Kuyruklar')}<button class="ib" style="width:22px;height:22px" data-a="newq" aria-label="${T('Yeni kuyruk')}" title="${T('Yeni kuyruk')}">${icon('plus', 14)}</button></h3>` + S.meta.queues.map((x) => b('q:' + x.id, x.schedule.on ? 'wait' : 'list', x.name, q[x.id], !x.active)).join('')
    + `</div><div><button class="nav" data-a="grab">${icon('globe')}<span>${T('Site tarayıcı')}</span></button><button class="nav" data-a="stats">${icon('chart')}<span>${T('İstatistik')}</span></button><button class="nav" data-a="settings">${icon('gear')}<span>${T('Ayarlar')}</span></button></div>`;
  const r = $('.rail'); if (r._h !== html) { const top = r.firstElementChild?.scrollTop || 0; const f = document.activeElement?.closest('.rail') && (document.activeElement.dataset.v || document.activeElement.dataset.a); r.innerHTML = html; r._h = html; r.firstElementChild.scrollTop = top; if (f) $$('.rail button').find((x) => x.dataset.v === f || x.dataset.a === f)?.focus(); }
  $$('em', r).forEach((e, i) => set(e, 'textContent', num[i])); // sayı yerinde değişir: düğme baştan çizilirse o sıradaki tık kaybolur
}
function renderCols() {
  const h = (k, t, cls = '') => `<button data-s="${k}" class="${cls} ${S.sort.k === k ? 's' : ''}">${T(t)}${S.sort.k === k ? (S.sort.d > 0 ? ' ↑' : ' ↓') : ''}</button>`;
  $('.cols').innerHTML = `<span></span>${h('name', 'Ad')}${h('size', 'Boyut')}${h('speed', 'Hız')}${h('eta', 'Kalan süre', 'c-eta')}${h('order', 'Sıra')}`;
}
function renderStat() {
  const s = S.meta.settings, lim = S.meta.scheduledLimit || s.limitOn, kb = S.meta.scheduledLimit ? (s.limitOn ? Math.min(s.limitKB, s.speedSchedule.limitKB) : s.speedSchedule.limitKB) : s.limitKB, w = { none: 'Bir şey yapma', quit: 'Uygulamayı kapat', sleep: 'Uyku moduna geç', shutdown: 'Bilgisayarı kapat' }[S.meta.whenDone], name = (t) => `title="${T(t)}" aria-label="${T(t)}"`;
  const html = `<span class="big"></span><button data-a="limit" class="${lim ? 'on' : ''}">${icon('gauge', 15)}${lim ? fmtSpeed(kb * 1024) : T('Sınırsız')}</button>${S.meta.quotaUntil ? `<button data-a="quota" class="on">${T('Kota doldu, devam:')} ${fmtWhen(S.meta.quotaUntil)}</button>` : ''}<span class="sp"></span><button data-a="watch" class="${s.clipboardWatch ? 'on' : ''}" aria-pressed="${s.clipboardWatch}" ${name('Panoyu izle')}>${icon('clip', 15)}<span>${T('Panoyu izle')}</span></button><button data-a="ext" class="${S.meta.bridge.connected ? 'on' : ''}" ${name('Tarayıcı eklentisi')}>${icon('globe', 15)}<span>${T('Tarayıcı eklentisi')}</span></button><button data-a="done" class="${S.meta.whenDone !== 'none' ? 'on' : ''}">${icon('power', 15)}${T('Bitince')}: ${T(w)}</button>`;
  const e = $('.stat'); if (e._h !== html) { const f = document.activeElement?.closest('.stat') && document.activeElement.dataset.a; e.innerHTML = html; e._h = html; if (f) $(`.stat [data-a=${f}]`)?.focus(); }
  set(e.firstElementChild, 'textContent', fmtSpeed(S.speed)); // yalnızca hız yazısı değişir, düğmeler yerinde kalır
}

function setView(v) { S.view = v; S.sel.clear(); S.cur = null; S.at = 0; $('.list').scrollTop = 0; renderRail(); draw2(); }
/** Süz, sırala, yalnızca görünen satırları çiz: binlerce indirmede de akıcı kalır. */
function draw2() {
  const f = test(S.view), w = fold(S.q).split(/\s+/).filter(Boolean), { k, d } = S.sort, at = shown.findIndex((i) => i.id === S.cur);
  shown = [...S.items.values()].filter((i) => f(i) && w.every((x) => fold(i.name + ' ' + i.url).includes(x)));
  const key = { name: (i) => i.name, size: (i) => i.size, speed: (i) => i.speed || 0, eta: (i) => { const e = eta(i); return Number.isFinite(e) ? e : 1e15; }, order: (i) => i.order }[k];
  shown.sort((a, b) => { const x = key(a), y = key(b); return d * (typeof x === 'string' ? x.localeCompare(y, LANG, { numeric: true }) : x - y); });
  if (S.sel.size) { const ids = new Set(shown.map((i) => i.id)); for (const id of S.sel) if (!ids.has(id)) S.sel.delete(id); } // görünmeyen satır seçili kalmasın: Sil onu da silerdi
  if (at >= 0 && !shown.some((i) => i.id === S.cur)) S.at = at; // silinen satırın yeri: ok tuşları oradan sürer
  const pad = $('.pad'), empty = !shown.length;
  if (empty) { for (const r of rows.values()) r.remove(); rows.clear(); pad.style.height = '100%'; const none = !S.items.size, h = none ? 'Henüz indirme yok' : w.length ? 'Bu görünümde aramana uyan indirme yok' : 'Bu görünümde indirme yok'; if (pad.dataset.e !== h) { pad.dataset.e = h; pad.innerHTML = `<div class="empty">${LOGO.replaceAll('"22"', '"52"')}<h2>${T(h)}</h2>${none ? `<p>${T('Bir bağlantı yapıştır, sürükleyip bırak ya da panodakileri topluca al.')}</p><div><button class="btn red" data-a="add">${T('Yeni indirme')}</button><button class="btn" data-a="clip">${T('Panodan indir')}</button></div>` : ''}</div>`; } }
  else { if (pad.dataset.e) { delete pad.dataset.e; pad.innerHTML = ''; } pad.style.height = shown.length * ROW + 'px'; }
  $('.cols').style.visibility = empty ? 'hidden' : '';
  drawRows(); drawDetail();
}
function drawRows() {
  const l = $('.list'), a = Math.max(0, Math.floor(l.scrollTop / ROW) - 3), b = Math.min(shown.length, Math.ceil((l.scrollTop + l.clientHeight) / ROW) + 3), keep = new Set();
  for (let n = a; n < b; n++) {
    const i = shown[n]; keep.add(i.id); let r = rows.get(i.id);
    if (!r) { r = document.createElement('div'); r.className = 'row'; r.dataset.id = i.id; r.setAttribute('role', 'option'); r.draggable = true; r.innerHTML = '<span class="k"></span><div class="n"><b></b><canvas class="strip" height="4"></canvas><div class="sub"></div></div><span class="r"></span><span class="r"></span><span class="r c-eta"></span><span class="a"></span>'; rows.set(i.id, r); $('.pad').append(r); }
    r.style.top = n * ROW + 'px'; paintRow(r, i);
  }
  for (const [id, r] of rows) if (!keep.has(id)) { r.remove(); rows.delete(id); }
}
function set(el, k, v) { if (el['_' + k] !== v) { el['_' + k] = v; el[k] = v; } }
function paintRow(r, i) {
  const c = r.children, sel = S.sel.has(i.id), run = i.status === 'downloading', done = i.status === 'completed';
  r.classList.toggle('sel', sel); r.setAttribute('aria-selected', sel);
  set(c[0], 'innerHTML', icon(i.category in P ? i.category : 'folder')); set(c[1].children[0], 'textContent', i.name); set(c[1].children[0], 'title', i.name);
  const strip = c[1].children[1], sub = c[1].children[2], behind = i.status === 'queued' && i.behind, retry = behind || (i.status === 'queued' && i.retryAt > Date.now()), bar = !done && !retry && i.status !== 'error' && !taping(i) && (i.downloaded > 0 || run); // canlı yayının sonu belli değil, çubuk yerine durumu yazılır
  strip.style.display = bar ? '' : 'none'; if (bar) paintSegs(strip, i, 4);
  sub.style.display = bar ? 'none' : ''; set(sub, 'textContent', done && !i.phase ? `${T('Tamamlandı')} · ${new Date(i.finished).toLocaleString(LANG, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : statusText(i)); sub.classList.toggle('bad', (retry && !behind) || i.status === 'error');
  set(c[2], 'textContent', done || !i.downloaded ? (i.size >= 0 ? fmtSize(i.size) : '—') : i.size > 0 ? `${fmtPct(pct(i) * 100)} / ${fmtSize(i.size)}` : fmtSize(i.downloaded));
  set(c[3], 'textContent', run && !i.phase ? fmtSpeed(i.speed) : bar ? statusText(i) : ''); // çubuk yoksa durum adın altında yazar, iki kez yazılmaz
  set(c[4], 'textContent', run ? fmtTime(eta(i)) : '');
  const b = (a, ic, t) => `<button class="ib" tabindex="-1" data-r="${a}" title="${T(t)}" aria-label="${T(t)}">${icon(ic, 16)}</button>`;
  set(c[5], 'innerHTML', (done ? b('reveal', 'folder', 'Klasörde göster') : taping(i) ? b('pause', 'stop', 'Kaydı bitir') : ['downloading', 'queued'].includes(i.status) ? b('pause', 'pause', 'Duraklat') : i.status === 'error' ? (dead(i) ? b('renew', 'link', 'Yeni bağlantıyla sürdür') : '') + b('resume', 'retry', 'Sürdür') : i.status === 'paused' ? b('resume', 'play', 'Sürdür') : '') + b('remove', 'x', 'Sil'));
}
/** Dosyanın gerçekten inmiş aralıklarını çizer. */
function paintSegs(cv, i, h) {
  const w = cv.clientWidth, d = devicePixelRatio; if (!w) return;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = i.status === 'paused' || i.status === 'queued' ? '#8f4247' : '#e8212e';
  if (i.status === 'completed') { g.fillStyle = '#e8212e'; }
  for (const [a, b] of i.seg || []) g.fillRect(a * cv.width, 0, Math.max(d, (b - a) * cv.width), cv.height);
}
function drawDetail() {
  // Hata nedeni ya da altyazı satırı gelince panel uzar, liste kısalır: görünen seçili satır panelin arkasında kalmasın. (±1: %125 gibi ölçeklerde kaydırma ekran noktasına yuvarlanır)
  const l = $('.list'), [id] = S.sel, y = shown.findIndex((i) => i.id === id) * ROW, acik = y >= l.scrollTop - 1 && y + ROW <= l.scrollTop + l.clientHeight + 1;
  paintDetail(); if (acik && S.sel.size === 1) reach(id);
  $('#toasts').style.setProperty('--det', $('.det').offsetHeight + 'px'); // bildirimler ayrıntı panelini örtmesin
}
function paintDetail() {
  const p = $('.det'), i = S.sel.size === 1 ? S.items.get([...S.sel][0]) : null;
  if (!i) { if (!p.hidden) { p.hidden = true; p.dataset.id = ''; drawRows(); } return; }
  if (p.dataset.id !== i.id || p.hidden) { p.hidden = false; p.dataset.id = i.id; p.innerHTML = '<div style="min-width:0"><h2></h2><canvas class="map"></canvas><dl></dl></div><div class="gr"><div class="gh"><span></span><span></span></div><canvas class="g"></canvas></div>'; }
  $('h2', p).textContent = i.name; paintSegs($('.map', p), i, 22);
  const rowsD = [['Durum', statusText(i)], ['Boyut', i.size >= 0 ? (i.status === 'completed' ? fmtSize(i.size) : `${fmtSize(i.downloaded)} / ${fmtSize(i.size)}`) : i.downloaded ? fmtSize(i.downloaded) : '—'], ['Etkin bağlantı', i.kind === 'http' ? `${i.live || 0}` : i.kind === 'torrent' ? `${i.peers || 0} ${T('Eş').toLowerCase()}` : '—'], ['Kalan süre', fmtTime(eta(i))], ['Konum', i.path || i.dir], ['Kaynak', i.url]];
  if (i.subs) rowsD.splice(2, 0, ['Altyazı', i.subs.map((s) => langName(s.lang) + (s.bad ? ` (${T('alınamadı')})` : s.auto ? ` (${T('otomatik')})` : '')).join(', ') || T('Bulunamadı')]);
  // Hatanın teknik metni ipucunda durur; nedeni yalnızca o metinde yazan türlerde açıkça görünür.
  const why = i.error || {}; if (why.message && why.message !== why.code && why.code !== 'http' && !i.behind) { rowsD[0][2] = `${errText(why)}: ${why.message}`; if (['media', 'ftp', 'torrent'].includes(why.code)) rowsD[0][1] = rowsD[0][2]; }
  if (i.checksumOk) rowsD[0][1] += ` · ${T('Doğrulandı')}`; if (i.extracted) rowsD[0][1] += ` · ${T('Arşiv açıldı')}`; if (i.extracted === false) rowsD[0][1] += ` · ${T('Arşiv açılamadı')}`;
  const uzun = rowsD[0][1].length > 30, tek = (rowsD.length - uzun) % 2 && rowsD.length - 1; // son satırda tek kalan adres satırın tamamını kullanır
  const html = rowsD.map(([a, b, t], n) => `<dt>${T(a)}</dt><dd class="${!n && uzun ? 'wide' : n && n === tek ? 'tek' : ''}" title="${esc(t || b)}">${esc(b)}</dd>`).join(''), dl = $('dl', p); if (dl._h !== html && !(getSelection().toString() && dl.contains(getSelection().anchorNode))) { dl.innerHTML = html; dl._h = html; }
  i.hist = i.hist || [];
  const max = Math.max(1024, ...i.hist), gh = $('.gh', p).children; gh[0].textContent = T('Hız'); gh[1].textContent = i.status === 'downloading' ? fmtSpeed(i.speed) : '';
  const cv = $('.g', p), d = devicePixelRatio; cv.width = 250 * d; cv.height = 96 * d; const g = cv.getContext('2d'); g.scale(d, d); g.strokeStyle = '#2a2424'; for (const y of [0.5, 48, 95.5]) { g.beginPath(); g.moveTo(0, y); g.lineTo(250, y); g.stroke(); }
  if (i.hist.length > 1) { g.beginPath(); i.hist.forEach((v, n) => { const x = 250 - (i.hist.length - 1 - n) * (250 / 119), y = 94 - (v / max) * 88; n ? g.lineTo(x, y) : g.moveTo(x, y); }); g.strokeStyle = '#ff3d49'; g.lineWidth = 1.5; g.lineJoin = 'round'; g.stroke(); }
}

// ── Eylemler ─────────────────────────────────────────────
/** Ayarı değiştirir; arka arkaya basışlar da güncel değere göre işlesin diye sonucu hemen alır. */
async function put(p) { await call('setSettings', p); S.meta = await lu.call('meta'); renderStat(); }
async function fromClip() { const l = await call('clipboard'); if (!l) return; if (!l.length) return toast(T('Panoda bağlantı bulunamadı')); addDialog({ links: l.map((x) => x.url) }); }
async function importList() { const l = await call('importList'); if (l) l.length ? addDialog({ links: l.map((x) => x.url) }) : toast(T('Dosyada bağlantı bulunamadı')); }
const ACT = {
  add: () => addDialog(), clip: fromClip, resumeAll: () => call('resumeAll'), pauseAll: () => call('pauseAll'), grab: grabDialog, stats: statsDialog, settings: () => settingsDialog(), newq: () => queueDialog(),
  limit: () => put({ limitOn: !S.meta.settings.limitOn }), watch: () => put({ clipboardWatch: !S.meta.settings.clipboardWatch }), ext: () => settingsDialog('Tarayıcı'), quota: () => settingsDialog('İndirme'),
  done: (e) => { const r = e.getBoundingClientRect(); menu(r.left, r.top - 4, [['none', 'Bir şey yapma'], ['quit', 'Uygulamayı kapat'], ['sleep', 'Uyku moduna geç'], ['shutdown', 'Bilgisayarı kapat']].map(([k, t]) => ({ t: T(t), on: S.meta.whenDone === k, run: () => call('setWhenDone', k) }))); },
  more: (e) => { const r = e.getBoundingClientRect(); menu(r.right - 216, r.bottom + 4, [{ t: T('Komut ara'), k: 'Ctrl K', run: palette }, { t: T('İndirme klasörünü aç'), run: () => call('openBase') }, { t: T('Telefondan gönder'), run: () => settingsDialog('Telefon') }, null, { t: T('Listeyi içe aktar'), run: importList }, { t: T('Listeyi dışa aktar'), run: () => call('exportList') }, null, { t: T('Tamamlananları temizle'), run: () => call('clearCompleted') }]); },
};
function rowAct(a, ids) { if (a === 'remove') removeDialog(ids); else if (a === 'renew') renewDialog(S.items.get(ids[0])); else if (a === 'reveal' || a === 'open') call(a, ids[0]); else call(a, ids); }
function itemMenu(x, y) {
  const ids = [...S.sel], its = ids.map((i) => S.items.get(i)).filter(Boolean), one = its.length === 1 ? its[0] : null, any = (f) => its.some(f); if (!its.length) return;
  menu(x, y, [
    ...(one && one.status === 'completed' ? [{ t: T('Aç'), k: 'Enter', run: () => call('open', one.id) }] : []), { t: T('Klasörde göster'), off: !one, run: () => call('reveal', one.id) }, null,
    { t: T('Sürdür'), off: !any((i) => ['paused', 'error'].includes(i.status)), run: () => call('resume', ids) }, { t: T('Yeni bağlantıyla sürdür') + '…', off: !one || one.status === 'completed' || one.kind === 'torrent' || taping(one), run: () => renewDialog(one) }, { t: T('Hemen başlat'), off: !any((i) => ['paused', 'error', 'queued'].includes(i.status)), run: () => call('start', ids) }, { t: T(its.every(taping) ? 'Kaydı bitir' : 'Duraklat'), off: !any((i) => ['downloading', 'queued'].includes(i.status)), run: () => call('pause', ids) }, { t: T('Yeniden indir'), off: any((i) => i.status === 'downloading'), run: () => call('redownload', ids) }, null,
    { t: T('En üste taşı'), run: () => call('move', ids, S.sort.d > 0 ? 'top' : 'bottom') }, { t: T('Yukarı taşı'), run: () => call('move', ids, S.sort.d > 0 ? 'up' : 'down') }, { t: T('Aşağı taşı'), run: () => call('move', ids, S.sort.d > 0 ? 'down' : 'up') }, { t: T('En alta taşı'), run: () => call('move', ids, S.sort.d > 0 ? 'bottom' : 'top') }, null,
    { t: T('Kategoriye taşı') + '…', run: () => menu(x, y, S.meta.categories.map((c) => ({ t: T(c.name), on: its.every((i) => i.category === c.id), run: () => call('update', ids, { category: c.id }) }))) }, { t: T('Bağlantıyı kopyala'), k: 'Ctrl C', run: copySel }, { t: T('Özellikler'), k: 'F2', off: !one, run: () => propsDialog(one) }, null, { t: T('Sil'), k: 'Del', danger: true, run: () => removeDialog(ids) },
  ]);
}
function copySel() { const u = shown.filter((i) => S.sel.has(i.id)).map((i) => i.url); if (u.length) { call('copy', u.join('\n')); toast(T('Kopyalandı'), { ms: 1800 }); } }
function select(id, e = {}) {
  S.cur = id;
  if (e.shiftKey && S.anchor) { const a = shown.findIndex((i) => i.id === S.anchor), b = shown.findIndex((i) => i.id === id); if (a >= 0) { S.sel = new Set(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.id)); drawRows(); drawDetail(); reach(id); return; } }
  if (e.ctrlKey || e.metaKey) S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); else S.sel = new Set([id]);
  S.anchor = id; drawRows(); drawDetail(); reach(id);
}
/** Satırı görünür yere kaydırır: ayrıntı paneli açılınca liste kısalır, alttaki satır panelin arkasında kalırdı. */
function reach(id) { const l = $('.list'), y = shown.findIndex((i) => i.id === id) * ROW; if (y < 0) return; if (y < l.scrollTop) l.scrollTop = y; else if (y + ROW > l.scrollTop + l.clientHeight) l.scrollTop = y + ROW - l.clientHeight; }

document.addEventListener('click', (e) => {
  const r = e.target.closest('.row'), id = r?.dataset.id;
  if (e.detail !== 2) { first = id; pressed = e.target.closest('button') ? null : id; } else if (first && id && id !== first) return; // çift tıkın ikincisi: ayrıntı paneli açılınca satırlar kayar, silinen satırın yerine alttaki gelir
  const a = e.target.closest('#app [data-a]'); if (a) return ACT[a.dataset.a](a);
  const v = e.target.closest('[data-v]'); if (v) return setView(v.dataset.v);
  const s = e.target.closest('[data-s]'); if (s && s.closest('.cols')) { const k = s.dataset.s; S.sort = { k, d: S.sort.k === k ? -S.sort.d : k === 'name' || k === 'eta' ? 1 : -1 }; renderCols(); return draw2(); }
  if (r) { const b = e.target.closest('[data-r]'); if (b) return rowAct(b.dataset.r, [r.dataset.id]); return select(r.dataset.id, e); }
  if (e.target.closest('.list')) { S.sel.clear(); drawRows(); drawDetail(); }
});
document.addEventListener('dblclick', () => { const i = S.items.get(pressed); if (!i) return; getSelection().empty(); i.status === 'completed' ? call('open', i.id) : propsDialog(i); });
// Yer darlığından kesilen yazının tamamı üzerine gelince görünür.
document.addEventListener('mouseover', ({ target: x }) => { if (x.title && x.title !== x._t) return; if (x.scrollWidth > x.clientWidth && getComputedStyle(x).textOverflow === 'ellipsis') x.title = x._t = x.textContent; else if (x._t) { x._t = ''; x.removeAttribute('title'); } });
document.addEventListener('contextmenu', (e) => {
  const f = e.target.closest('input:not([type=checkbox]),textarea'), yazi = getSelection().toString();
  if (f || (yazi && e.target.closest('.det,.modal'))) {
    const at = e.clientX || e.clientY ? [e.clientX, e.clientY] : [f.getBoundingClientRect().left + 12, f.getBoundingClientRect().bottom], on = f ? f.type !== 'password' && f.selectionStart !== f.selectionEnd || f.selectionStart === null : true, is = (n) => () => call('edit', n);
    return menu(...at, f ? [{ t: T('Kes'), k: 'Ctrl+X', off: !on, run: is('cut') }, { t: T('Kopyala'), k: 'Ctrl+C', off: !on, run: is('copy') }, { t: T('Yapıştır'), k: 'Ctrl+V', run: is('paste') }, 0, { t: T('Tümünü seç'), k: 'Ctrl+A', run: is('selectAll') }] : [{ t: T('Kopyala'), k: 'Ctrl+C', run: () => call('copy', yazi) }]);
  }
  const r = e.target.closest('.row'); if (r) { if (!S.sel.has(r.dataset.id)) select(r.dataset.id); return itemMenu(e.clientX, e.clientY); }
  // Klavyedeki menü tuşu
  if (e.target.closest('.list') && S.sel.size && !e.button) { const b = (rows.get(S.cur) || $('.row.sel') || $('.list')).getBoundingClientRect(); return itemMenu(b.left + 60, b.top + 40); }
  const v = e.target.closest('[data-v^="q:"]'); if (v) { const q = S.meta.queues.find((x) => x.id === v.dataset.v.slice(2)); menu(e.clientX, e.clientY, [{ t: T(q.active ? 'Kuyruğu durdur' : 'Kuyruğu başlat'), run: () => call('setQueueActive', q.id, !q.active) }, { t: T('Kuyruğu düzenle'), run: () => queueDialog(q) }]); }
});
addEventListener('keydown', (e) => document.body.classList.toggle('tab', e.key === 'Tab'), true); // listenin çevresindeki halka yalnızca Tab ile gelince görünür
document.addEventListener('keydown', (e) => {
  if ($('#layer').children.length || $('.menu')) return;
  const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
  if (c && k === 'k') { e.preventDefault(); return palette(); } if (c && k === 'n') return addDialog(); if (c && k === 'f') return $('#q').focus(); if (c && k === ',') return settingsDialog();
  if (c && k === 'v' && !typing) { e.preventDefault(); return fromClip(); } if (typing) { if (k === 'escape') { e.target.value = S.q = ''; draw2(); $('.list').focus(); } return; }
  const ids = [...S.sel];
  if (c && k === 'a') { e.preventDefault(); S.sel = new Set(shown.map((i) => i.id)); drawRows(); drawDetail(); } else if (c && k === 'c' && !getSelection().toString()) copySel();
  else if (k === 'delete' && ids.length) removeDialog(ids); else if (k === 'f2' && ids.length === 1) propsDialog(S.items.get(ids[0]));
  else if (k === 'enter' && ids.length === 1 && !e.target.closest('button')) { const i = S.items.get(ids[0]); i.status === 'completed' ? call('open', i.id) : propsDialog(i); }
  else if (k === ' ' && ids.length && !e.target.closest('button')) { e.preventDefault(); call(ids.some((i) => ['downloading', 'queued'].includes(S.items.get(i).status)) ? 'pause' : 'resume', ids); }
  else if (k === 'escape') { S.sel.clear(); drawRows(); drawDetail(); }
  else if ((k === 'arrowdown' || k === 'arrowup') && shown.length) { e.preventDefault(); const c = shown.findIndex((i) => i.id === S.cur), n = Math.max(0, Math.min(shown.length - 1, c < 0 ? S.at - (k === 'arrowdown' ? 0 : 1) : c + (k === 'arrowdown' ? 1 : -1))); select(shown[n].id, { shiftKey: e.shiftKey }); }
});
// Biten dosya pencereden dışarı (masaüstüne, klasöre, başka programa) sürüklenebilir.
let dragOut = false; addEventListener('mousemove', () => { dragOut = false; });
addEventListener('dragstart', (e) => { const r = e.target.closest?.('.row'); if (!r) return; e.preventDefault(); if (!S.sel.has(r.dataset.id)) select(r.dataset.id); const ids = [...S.sel].filter((i) => S.items.get(i)?.status === 'completed'); if (ids.length) { dragOut = true; call('drag', ids); } });
let dz = null; const dropOff = () => { dz?.remove(); dz = null; };
addEventListener('dragover', (e) => { e.preventDefault(); if (dragOut) return; if (!dz) { dz = document.createElement('div'); dz.className = 'dropz'; dz.textContent = T('Bağlantıları buraya bırak'); document.body.append(dz); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) dropOff(); });
addEventListener('drop', async (e) => {
  e.preventDefault(); dropOff(); if (dragOut) { dragOut = false; return; } const text = [e.dataTransfer.getData('text/uri-list'), e.dataTransfer.getData('text/plain')].join('\n'); let list = [], tor = 0;
  for (const f of e.dataTransfer.files) { if (/\.torrent$/i.test(f.name)) { tor++; await call('addTorrentFile', lu.pathOf(f)); } else if (/\.(txt|ef2|html?|csv|md)$/i.test(f.name) && f.size < 2e7) list = list.concat(await call('readList', await f.arrayBuffer()) || []); }
  const links = [...list, ...((text.trim() && await call('parse', text)) || [])].map((x) => x.url);
  if (links.length) { if (!renewOpen?.take({ links })) addDialog({ links }); } else if (!tor) toast(T('Bağlantı bulunamadı'));
});
addEventListener('resize', () => { drawRows(); drawDetail(); });

lu.on((t, d) => {
  if (t === 'add') { if (!renewOpen || !renewOpen.take(d, true)) addDialog(d); }
  else if (t === 'clip') { if (renewOpen) renewOpen.take(d); else if (!addOpen) toast(d.links.length === 1 ? T('Bağlantı kopyaladın') : `${d.links.length} ${T('bağlantı kopyaladın')}`, { action: T('İndir'), run: () => addDialog(d), ms: 8000, tag: 'clip' }); }
  else if (t === 'done' && document.hasFocus()) toast(`${d.name}: ${T('Tamamlandı')}`, { action: T('Aç'), run: () => call('open', d.id), tag: 'done' });
  else if (t === 'opening') toast(T('Dosya diske işleniyor, birazdan açılacak'), { tag: 'open' });
  else if (t === 'toast') toast(errText({ code: d.error, message: d.message }), { bad: true });
  else if (t === 'update' && S.meta) { S.meta.update = d; live?.(); if (d.status === 'ready') toast(`${T('Yeni sürüm hazır')}: ${d.version}`, { action: T('Yeniden başlat ve kur'), run: () => call('installUpdate'), ms: 60000, tag: 'update' }); }
  else if (t === 'tools') { const e = $('[data-tools]'); if (e) e.textContent = d.done ? T('Video inceleniyor') + '…' : `${T('Video araçları hazırlanıyor')}: ${d.label} ${d.total ? fmtPct((d.got / d.total) * 100) : fmtSize(d.got)}`; }
  else if (t === 'grab') { const e = $('[data-grab]'); if (e) e.textContent = `${T('Taranıyor')}: ${fmtCount(d.pages, 'sayfa')}, ${fmtCount(d.files, 'dosya')}`; }
  else if (t === 'countdown') {
    if (!d) { const c = countModal; countModal = null; c?.close(); return; }
    if (!countModal) countModal = modal({ title: T('İndirmeler bitti'), body: `<div class="body count"><b></b><p>${T({ quit: 'saniye sonra uygulama kapanacak', sleep: 'saniye sonra bilgisayar uyku moduna geçecek', shutdown: 'saniye sonra bilgisayar kapanacak' }[d.act])}</p></div>`, foot: `<button class="btn red" data-close>${T('Vazgeç')}</button>`, onClose: () => { if (countModal) { countModal = null; call('cancelCountdown'); } } });
    $('b', countModal.el).textContent = d.left;
  } else if (t === 'tick' && S.meta) {
    let order = false;
    for (const i of d.items) { const o = S.items.get(i.id); i.hist = o?.hist || []; if (i.status === 'downloading') { i.hist.push(i.speed); if (i.hist.length > 120) i.hist.shift(); } if (!o || o.status !== i.status || o.category !== i.category || o.queue !== i.queue || o.order !== i.order || o.name !== i.name) order = true; S.items.set(i.id, i); }
    for (const id of d.removed) { order = S.items.delete(id) || order; }
    S.speed = d.speed; S.active = d.active; S.history = d.history; if (d.early && addOpen) addOpen.early(d.early);
    if (d.meta) { S.meta = d.meta; if (LANG !== d.meta.locale) { LANG = d.meta.locale; return renderShell(); } live?.(); }
    if (order || d.meta) renderRail(); renderStat();
    if (order || (d.items.length && ['speed', 'eta', 'size'].includes(S.sort.k))) draw2(); else if (d.items.length || d.meta) { const m = new Map(d.items.map((i) => [i.id, i])); shown = shown.map((i) => m.get(i.id) || i); drawRows(); drawDetail(); }
  }
});
lu.call('snapshot').then((s) => { S.meta = s.meta; LANG = s.meta.locale; s.items.forEach((i) => S.items.set(i.id, i)); renderShell(); });
