'use strict';
// Eklentinin arka planı sahte bir tarayıcıda: olaylar rastgele gecikmelerle gelir. Gerçek Chrome, Edge ve Chromium aynı işi başka sırayla bildirir; sonuç sıraya bağlı olmamalı.
const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const EXT = process.env.EKLENTI || path.join(__dirname, '../extension'), kod = Object.fromEntries(['dil.js', 'background.js'].map((f) => [f, new vm.Script(fs.readFileSync(path.join(EXT, f), 'utf8'), { filename: f })]));
const S = 'https://film.test', zar = (n) => () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const ANA = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2\n1080.m3u8\n', liste = (s) => `#EXTM3U\n${'#EXTINF:10,\n1.ts\n'.repeat(s / 10)}#EXT-X-ENDLIST\n`;

/** olay: olayların eklentiye en çok kaç ms geç geldiği. Saat sahtedir, beklemeler anında geçer. */
function tarayici(rnd, olay) {
  let now = 1.7e12, n = 0; const q = [], at = (t, f) => q.push([t, n++, f]), later = (ms, f) => at(now + ms, f), log = [];
  const yayin = () => { const l = []; return { addListener: (f) => l.push(f), hasListeners: () => l.length > 0, fire: (...a) => { for (const f of l) f(...a); } }; };
  const depo = () => { const d = {}; let son = 0; const op = (f) => new Promise((ok) => at((son = Math.max(son, now + rnd() * 2)), () => ok(f()))); return { d, get: (k) => op(() => structuredClone(k == null ? d : typeof k === 'string' ? (k in d ? { [k]: d[k] } : {}) : Object.fromEntries(Object.keys(k).map((x) => [x, x in d ? d[x] : k[x]])))), set: (o) => { o = structuredClone(o); return op(() => void Object.assign(d, o)); }, remove: (l) => op(() => { for (const k of [].concat(l)) delete d[k]; }) }; };
  let belgeNo = 0, sayfa; const belge = (url) => ({ url, doc: 'belge' + ++belgeNo, moved: 0, on: true, dur: 1200, seen: [] }); sayfa = belge(S + '/'); const sekme = () => ({ id: 1, url: sayfa.url, title: 'Film', active: true }), rozet = { text: '' }, istek = [];
  let c, nesil = 0; const local = depo(), session = depo(), uyan = () => { const ben = ++nesil, later = (ms, f) => at(now + ms, () => ben === nesil && f()), bekle = (ms) => new Promise((ok) => later(ms, ok)); c = { runtime: { getURL: (x) => 'chrome-extension://lu/' + x, getManifest: () => ({ version: '1.0.0' }), onStartup: yayin(), onInstalled: yayin(), onMessage: yayin(), reload() {} }, storage: { local, session, onChanged: yayin() }, cookies: { getAll: async () => [], getAllCookieStores: async () => [] },
    webRequest: Object.fromEntries(['onBeforeRequest', 'onSendHeaders', 'onHeadersReceived', 'onErrorOccurred', 'onCompleted', 'onBeforeRedirect'].map((k) => [k, yayin()])), downloads: { onDeterminingFilename: yayin(), onCreated: yayin(), onChanged: yayin(), cancel() {}, erase() {} }, contextMenus: { removeAll: (f) => f(), create() {}, onClicked: yayin() },
    action: { setBadgeText: async ({ text }) => { rozet.text = text; }, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} }, tabs: { onUpdated: yayin(), onRemoved: yayin(), query: async () => [sekme()], get: async () => sekme(), sendMessage: async () => [] },
    scripting: { executeScript: async ({ func }) => { await bekle(rnd() * olay); const r = func?.name === 'peek' ? { origin: S, moved: sayfa.moved, on: sayfa.on, area: 230400, src: 'blob:' + S + '/1', dur: sayfa.dur, seen: [...sayfa.seen].sort((a, b) => (a.at < sayfa.moved) - (b.at < sayfa.moved)) } : null; await bekle(rnd() * 3); return structuredClone([{ frameId: 0, documentId: sayfa.doc, result: r }]); } } };
  const g = { chrome: c, URL, URLSearchParams, structuredClone, console, navigator: { language: 'tr', userAgent: 'x' }, setTimeout: (f, ms = 0, ...a) => { const h = { on: true }; later(ms, () => h.on && f(...a)); return h; }, clearTimeout: (h) => { if (h) h.on = false; }, AbortSignal: { timeout: () => null },
    fetch: async (u) => { await bekle(1 + rnd() * olay); if (String(u).startsWith('chrome-extension:')) return { ok: true, json: async () => ({ port: 1, token: 'x' }) }; if (String(u).startsWith('http://127.0.0.1')) return { ok: true, status: 200, json: async () => ({ ok: true, lang: 'tr', version: '1.0.0', minKB: 0 }) }; istek.push(u); const p = new URL(u).pathname; return { ok: true, status: 200, url: u, text: async () => (/ana/.test(p) ? ANA : /canli/.test(p) ? '#EXTM3U\n#EXTINF:6,\n77.ts\n' : liste(/reklam/.test(p) ? 30 : 1200)) }; } };
  class D extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return Math.round(now); } } g.Date = D; g.self = g; g.importScripts = (f) => kod[f].runInContext(g); vm.createContext(g); kod['background.js'].runInContext(g); }; uyan(); let no = 0;
  const p = { get sayfa() { return sayfa; }, get an() { return now; }, rozet, istek, log, depo: session.d, uyan: () => { uyan(); log.push([Math.round(now), 'arka plan yeniden başladı']); }, bekle: async (ms) => { const son = now + ms; for (;;) { await new Promise(setImmediate); q.sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (!q.length || q[0][0] > son) { now = son; return; } const [t, , f] = q.shift(); now = Math.max(now, t); f(); } },
    /** Sayfa yayın listesi ister; istek bitince sayfanın kendi kaydına da düşer. */
    iste: async (...l) => { for (const u of l) { const id = String(++no), t0 = now, b = sayfa, d = { requestId: id, url: S + u, tabId: 1, frameId: 0, documentId: sayfa.doc, documentLifecycle: 'active', type: 'xmlhttprequest', method: 'GET', statusCode: 200, initiator: S, responseHeaders: [{ name: 'Content-Type', value: 'application/vnd.apple.mpegurl' }] }; await p.bekle(1 + rnd() * 6); const e = { ...d, timeStamp: now }; later(rnd() * olay, () => c.webRequest.onHeadersReceived.fire(e)); log.push([Math.round(now), u]); await p.bekle(rnd() * 3); b.seen.push({ url: S + u, at: t0, referer: b.url }); } },
    git: (yol) => { sayfa.url = S + yol; sayfa.moved = Math.round(now) - 1000; const g = rnd() * olay; log.push([Math.round(now), '→ ' + yol]); later(g, () => c.tabs.onUpdated.fire(1, { status: 'loading', url: S + yol }, sekme())); later(g + rnd() * 4, () => c.tabs.onUpdated.fire(1, { status: 'complete' }, sekme())); },
    /** Gerçek gezinme. eski: geri tuşuyla dönülen, tarayıcının sakladığı sayfa (ağdan istenmez). Yenilemede adres bildirilmez. */
    ac: async (yol, eski) => {
      const url = S + yol, ayni = url === sayfa.url && !eski, yeni = eski || belge(url), g = rnd() * olay; log.push([Math.round(now), (eski ? '← ' : ayni ? '⟳ ' : '⇒ ') + yol]);
      if (!eski) { const d = { requestId: String(++no), url, tabId: 1, frameId: 0, type: 'main_frame', method: 'GET', timeStamp: now, documentLifecycle: 'active' }; later(rnd() * olay, () => c.webRequest.onBeforeRequest.fire(d)); await p.bekle(olay + 5 + rnd() * 200); }
      sayfa = yeni; later(g, () => c.tabs.onUpdated.fire(1, { status: 'loading', ...(ayni ? {} : { url }) }, sekme())); later(Math.max(g, 40 + rnd() * 300), () => c.tabs.onUpdated.fire(1, { status: 'complete' }, sekme())); return yeni;
    },
    sor: async (m, sender = {}) => { let r; c.runtime.onMessage.fire({ tab: 1, ...m }, sender, (x) => { r = [x]; }); for (let i = 0; i < 400 && !r; i++) await p.bekle(20); return r && r[0]; },
    /** Videonun üstündeki düğmenin vereceği yayın. */
    hedef: async () => { const r = await p.sor({ t: 'options', dur: sayfa.dur, on: sayfa.on, src: 'blob:' + S + '/1' }, { tab: sekme(), url: sayfa.url, frameId: 0, documentId: sayfa.doc }); return r && r.url.replace(S, ''); },
    pencere: async () => (await p.sor({ t: 'state' })).media.map((m) => m.url.replace(S, '')) };
  return p;
}
/** Aynı belgede bölümden bölüme geçer; her bölümden sonra rozet, pencere ve düğme sorulur. sira: yayın adres değişmeden önce mi, sonra mı, ikisinin arasında mı isteniyor. */
async function bolumler(k) {
  const rnd = zar(k * 7919), p = tarayici(rnd, [3, 25, 120, 400][k % 4]); let bolum = 0;
  const ac = async (b, sira) => { const y = [`/s${b}/ana.m3u8`, `/s${b}/720.m3u8`], git = () => p.git('/dizi/' + b); bolum = b; if (sira === 1) { await p.iste(...y); return git(); } if (sira === 2) { await p.iste(y[0]); git(); return p.iste(y[1]); } git(); if (sira === 3) await p.bekle(rnd() * 900); return p.iste(...y); };
  await ac(1, 0); await p.bekle(1100 + rnd() * 2500);
  for (let i = 0; i < 4; i++) {
    if (rnd() < 0.3) p.uyan(); // boşta kalan arka planı tarayıcı kapatır, ilk olayda yeniden açar
    if (rnd() < 0.4) { await p.iste(`/s${bolum}/${rnd() < 0.5 ? '1080.m3u8' : '720.m3u8?yine=' + i}`); await p.bekle(1050 + rnd() * 1500); }
    let b; do b = 1 + Math.floor(rnd() * 3); while (b === bolum); await ac(b, Math.floor(rnd() * 4)); await p.bekle(1100 + rnd() * 2500);
    const son = `/s${bolum}/ana.m3u8`; assert.deepEqual([p.rozet.text, await p.pencere(), await p.hedef()], ['1', [son], son], `tohum ${k}, adım ${i}\n${p.log.slice(-12).map((x) => [x[0] - 1.7e12, x[1]].join(' ')).join('\n')}`);
  }
}
/** Reklamlı, canlı, ana listesiz ve videosuz sayfalar arasında rastgele gezinir: içeriden, bağlantıyla, yenileyerek, geri tuşuyla. */
async function karma(k) {
  const rnd = zar(k * 104729), p = tarayici(rnd, [3, 25, 120, 400][k % 4]), gecmis = []; let n = 0;
  const TUR = {
    film: async (y) => { await p.iste(y + '/ana.m3u8', y + '/720.m3u8'); p.sayfa.dur = 1200; return [[y + '/ana.m3u8'], y + '/ana.m3u8']; },
    sesli: async (y) => { await p.iste(y + '/goruntu.m3u8', y + '/ses.m3u8'); p.sayfa.dur = 1200; return [[y + '/goruntu.m3u8', y + '/ses.m3u8'], y + '/goruntu.m3u8']; },
    reklam: async (y) => { await p.iste(y + '/reklam/ana.m3u8', y + '/reklam/720.m3u8'); p.sayfa.dur = 30; await p.bekle(200 + rnd() * 5000); await p.iste(y + '/ana.m3u8', y + '/720.m3u8'); p.sayfa.dur = 1200; return [[y + '/reklam/ana.m3u8', y + '/ana.m3u8'], y + '/ana.m3u8']; },
    canli: async (y) => { p.sayfa.dur = 1e9; const l = 1 + Math.floor(rnd() * 5); for (let i = 1; i <= l; i++) { await p.iste(`${y}/canli.m3u8?t=${i}`); await p.bekle(1500 + rnd() * 3000); } return [[`${y}/canli.m3u8?t=${l}`], `${y}/canli.m3u8?t=${l}`]; },
  };
  await p.ac('/a'); let dogru;
  for (let i = 0; i < 6; i++) {
    const nasil = rnd(), tur = Object.keys(TUR)[Math.floor(rnd() * 4)], y = `/${tur[0]}${++n}`; if (rnd() < 0.25) p.uyan();
    if (nasil < 0.35 && i) p.git(y); else if (nasil < 0.5 && gecmis.length) { const g = gecmis.splice(Math.floor(rnd() * gecmis.length), 1)[0]; await p.ac(g.b.url.replace(S, ''), g.b); dogru = g.dogru; await p.bekle(1500); }
    else { if (i) gecmis.push({ b: p.sayfa, dogru }); await p.ac(nasil < 0.65 && i ? p.sayfa.url.replace(S, '') : y); }
    if (!(nasil >= 0.35 && nasil < 0.5 && dogru === p.sayfa.dogru) || !dogru) { dogru = await TUR[tur](y); p.sayfa.dogru = dogru; }
    await p.bekle(1600 + rnd() * 2500);
    assert.deepEqual([p.rozet.text, (await p.pencere()).sort(), await p.hedef()], [String(dogru[0].length), [...dogru[0]].sort(), dogru[1]], `tohum ${k}, adım ${i}\n${p.log.slice(-16).map((x) => [x[0] - 1.7e12, x[1]].join(' ')).join('\n')}`);
  }
}
module.exports = { tarayici, zar, S, bolumler, karma };

if (process.env.NODE_TEST_CONTEXT) {
  test('bölümden bölüme geçilen sayfada olaylar hangi sırayla gelirse gelsin rozet, pencere ve düğme aynı videoyu gösteriyor', async () => { for (let k = 1; k <= 200; k++) await bolumler(k); });
  test('reklamlı, canlı, ana listesiz yayınlar arasında gezerken, sayfa yenilenip geri dönülürken ve eklenti uyuyup uyanırken de', async () => { for (let k = 1; k <= 150; k++) await karma(k); });
}
