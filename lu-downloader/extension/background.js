'use strict';
importScripts('dil.js');
const T = LuDil.T, WEB = ['http://*/*', 'https://*/*'];
const httpUrl = (u) => /^https?:/i.test(u || '');

// ── Uygulamayla konuşma ──────────────────────────────────
let cfg = null, stale = '', taking = 0; // taking: Lu'ya sorulmakta olan indirmeler
async function config(fresh) {
  if (!cfg || fresh) cfg = await (await fetch(chrome.runtime.getURL('config.json'), { cache: 'no-store' })).json();
  return cfg;
}
/** Uygulama kapalıysa null, istek geri çevrildiyse { error } döner. */
async function app(path, body = {}, ms = 4000) {
  let c = await config().catch(() => null);
  for (let n = 0; c && n < 2; n++) {
    try {
      const r = await fetch(`http://127.0.0.1:${c.port}${path}`, { method: 'POST', headers: { 'X-Lu-Token': c.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
      if (r.status !== 401) return r.ok || r.status === 400 ? await r.json() : null;
    } catch (e) { if (e.name === 'TimeoutError') return null; }
    // Bağlantı noktası ya da anahtar değişmiş olabilir: ayar dosyasını yeniden oku.
    const old = c; c = await config(true).catch(() => null);
    if (c && c.port === old.port && c.token === old.token) return null;
  }
  return null;
}
/** Uygulama açık mı? Dilini ve sürümünü de öğrenir. */
async function ping() {
  await LuDil.ready;
  const p = await app('/ping', {}, 1500);
  if (p && p.lang && p.lang !== LuDil.lang) { LuDil.lang = p.lang; await chrome.storage.local.set({ lang: p.lang }); menus(); }
  if (p && p.version && p.version !== chrome.runtime.getManifest().version) stale = p.version;
  return p && !p.error ? p : null;
}
/** Uygulama güncellenince klasördeki eklenti de değişir; çalışan kopya her sürüm için bir kez kendini yeniler. */
async function renew() {
  const v = stale; stale = '';
  if (!v || (await chrome.storage.local.get('renewed')).renewed === v) return;
  await chrome.storage.local.set({ renewed: v }); const go = () => (taking ? setTimeout(go, 500) : chrome.runtime.reload()); setTimeout(go, 1500); // yanıtı beklenen indirme yarıda kalırsa dosya iki yere de iner
}
/** Gizli sekmenin çerezleri ayrı durur; hangi depo olduğu söylenmezse olağan profilin oturumu gider. */
async function cookies(url, tab) {
  if (!tab || !tab.incognito) return chrome.cookies.getAll({ url });
  const s = (await chrome.cookies.getAllCookieStores()).find((x) => x.tabIds.includes(tab.id)); return s ? chrome.cookies.getAll({ url, storeId: s.id }) : [];
}
async function cookie(url, tab) {
  try { return (await cookies(url, tab)).map((c) => `${c.name}=${c.value}`).join('; '); } catch { return ''; }
}
/** Video aracı çerezleri alan adlarıyla birlikte ister. */
async function jar(tab, ...urls) {
  const out = new Map();
  for (const url of urls) if (httpUrl(url)) for (const { name, value, domain, hostOnly, path, secure, expirationDate } of await cookies(url, tab).catch(() => [])) out.set([domain, path, name].join('\n'), { name, value, domain, hostOnly, path, secure, expirationDate });
  return [...out.values()];
}
const setting = async (k) => (await chrome.storage.local.get({ [k]: true }))[k];
const sendUrl = async (url, referer, more, tab) => app('/add', { url, referer, cookie: httpUrl(url) ? await cookie(url, tab) : '', userAgent: navigator.userAgent, ...more }, 11000);

// ── İndirmeleri yakala ───────────────────────────────────
let leave = 0; // Alt ile tıklanan indirme tarayıcıda kalır
chrome.webRequest.onBeforeRequest.addListener((d) => {
  if (d.type === 'main_frame' && d.tabId >= 0 && !d.documentId && d.documentLifecycle !== 'prerender') started.set(d.tabId, d.timeStamp); // sayfanın önden yüklettiği başka sayfa gezinme değildir
  if (d.method === 'GET') return;
  chain = chain.then(async () => { const { posts = {} } = await chrome.storage.session.get('posts'), now = Date.now(); for (const k in posts) if (now - posts[k] > 6e5) delete posts[k]; posts[d.url] = now; await chrome.storage.session.set({ posts }); }).catch(() => {});
}, { urls: WEB, types: ['main_frame', 'sub_frame'] });
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  taking++; const release = () => { taking--; try { suggest(); } catch {} };
  take(item).catch(() => false).then((ok) => {
    if (!ok) return release();
    // Ad verilmeden iptal edilir: önce ad verilirse tarayıcı "farklı kaydet" penceresini açabilir.
    chrome.downloads.cancel(item.id, () => { void chrome.runtime.lastError; chrome.downloads.erase({ id: item.id }); release(); });
  }).then(renew);
  return true;
});
/** Lu dosyayı alabiliyorsa true. Alamıyorsa tarayıcı kendi indirmesini sürdürür, hiçbir şey kaybolmaz. */
async function take(item) {
  const url = item.finalUrl || item.url;
  if (item.byExtensionId || item.incognito || !httpUrl(url) || Date.now() < leave || !(await setting('on'))) return false;
  await chain; if (((await chrome.storage.session.get('posts')).posts || {})[url]) return false; // formla istenen dosya adresinden yeniden istenemez
  const p = await ping(); if (!p) return false;
  const size = item.fileSize > 0 ? item.fileSize : item.totalBytes;
  if (size > 0 && size < p.minKB * 1024) return false;
  const name = (item.filename || '').split(/[\\/]/).pop(), ext = name.split('.').pop().toLowerCase();
  if (String(p.skip || '').toLowerCase().split(/[\s,;.]+/).filter(Boolean).includes(ext)) return false;
  const r = await sendUrl(url, item.referrer, { file: true, name, size, mime: item.mime });
  return !!r && !r.error && !r.refused;
}

// ── Sayfadaki videoları bul ──────────────────────────────
const STREAM = /mpegurl|dash\+xml/i, MEDIA = /^(video|audio)\//i, TYPES = ['media', 'xmlhttprequest', 'other', 'object'];
let chain = Promise.resolve(); // depolama yazmaları sıraya girer, aynı anda gelen yanıtlar birbirini ezmez
/** Adresin yakalanmış kaydı. via: yönlendirmenin öteki ucu. */
const hit = (list, u) => { const x = list.find((y) => y.url === u || y.via === u); return x && { ...x, url: u }; };
const within = (x, m) => m !== x && !!m.parts && (m.parts.includes(bare(x.url)) || m.parts.includes(bare(x.via || ''))); // x, m ana listesinin içinde geçiyor mu
const stored = async (k, none) => (await chrome.storage.session.get({ [k]: none }))[k], bare = (u) => u.split(/[?#]/)[0], shape = (x) => x.doc + bare(x.url).replace(/\d+/g, '0');
const key = (t) => 'tab' + t, oldKey = (t) => 'eski' + t, subKey = (t) => 'sub' + t, found = (t) => stored(key(t), []), subsIn = (t) => stored(subKey(t), { list: [], parts: [] });
const badge = (tabId, text, color, title = '') => Promise.all([chrome.action.setBadgeBackgroundColor({ color, tabId }), chrome.action.setBadgeText({ text, tabId }), chrome.action.setTitle({ title, tabId })]).catch(() => {}); // sekme kapanmış olabilir
const started = new Map(), since = new Map(), reading = new Set(); // sekme -> son sayfa isteğinin anı, sekme -> açık sayfanın başladığı an, listesi okunmakta olan sekmeler
/** Listeyi yazar. Çıkarılanlar "eski"de durur: geri tuşuyla dönülen ya da adresi kendi içinden değişen sayfada yine geçerli olabilirler. */
async function keep(tab, list, out = []) {
  await chrome.storage.session.set({ [key(tab)]: list, ...(out.length ? { [oldKey(tab)]: [...(await stored(oldKey(tab), [])), ...out].slice(-60) } : {}) });
  // Birden çok yayın görünüyorsa biri ötekinin kalitesi olabilir: ana listesi önce istenir, bu yüzden sırayla ve birer kez okunur. Sayı ancak bitince değişir.
  const shown = clear(list), m = shown.length > 1 && shown.find((x) => x.stream && !x.read); if (shown.length < 2 || !(m || reading.has(tab))) badge(tab, String(shown.length || ''), '#e8212e'); // açılır penceredekiyle aynı sayı
  if (!m || reading.has(tab)) return; reading.add(tab);
  look(m, tab).then(({ parts, dur }) => { reading.delete(tab); chain = chain.then(async () => { const l = await found(tab); for (const x of l) if (x.stream && x.doc === m.doc && bare(x.url) === bare(m.url)) Object.assign(x, { read: true }, parts && { parts }, dur === LIVE && { live: true }); await keep(tab, l); }).catch(() => {}); });
}
function remember(tab, m, hidden) {
  chain = chain.then(async () => {
    const list = await found(tab), subs = await subsIn(tab), mine = list.filter((x) => x.doc === m.doc && x.stream === m.stream), same = mine.find((x) => x.url === m.url); if ((same && !same.old && !same.parts && !(same.at < since.get(tab))) || subs.parts.includes(shape(m))) return; // yenilenen canlı liste
    if (same) list.splice(list.indexOf(same), 1); // önceki bölüme dönüldü, yayını yeniden istendi; adresin değiştiği daha bildirilmemiş olabilir
    if (hidden || m.at < since.get(tab)) return keep(tab, list, [m]);
    // Canlı yayının listesi her yenilemede başka sorguyla istenebilir; ötekileri kuyruktan düşürmesin.
    const twins = mine.filter((x) => (m.stream ? bare(x.url) === bare(m.url) : m.part && x.part && shape(x) === shape(m))); if (m.stream && twins.length) { const { read, parts, live } = twins.at(-1); Object.assign(m, { read, parts, live }); } if (m.stream && twins.length > 2) { m.first = twins[0].first ?? twins[0].at; list.splice(list.indexOf(twins[0]), 1); }
    // Betiğin istediği, adı yalnızca rakamla ayrılan dörtten çok dosya video değil, yayının parçalarıdır.
    if (!m.stream && twins.length > 3) { await chrome.storage.session.set({ [subKey(tab)]: { ...subs, parts: [...subs.parts, shape(m)].slice(-40) } }); return keep(tab, list.filter((x) => !twins.includes(x))); }
    list.push(m); if (list.length > 40) list.splice(Math.max(0, list.findIndex((x) => !x.stream)), 1);
    const past = m.stream ? list.filter((x) => x.at < since.get(tab)) : []; await keep(tab, list.filter((x) => !past.includes(x)), past); // adresi içinden değişen sayfanın yeni videosu geldi
  }).catch(() => {});
}
/** Sayfanın indirdiği altyazı dosyaları. Adresi yalnızca rakamla ayrılan dörtten çok dosya, yayının birkaç saniyelik altyazı parçalarıdır; onlar alınmaz. */
function rememberSub(tab, s) {
  chain = chain.then(async () => {
    const { list, parts } = await subsIn(tab), my = shape(s); if (parts.includes(my) || list.some((x) => x.url === s.url && x.doc === s.doc)) return;
    list.push(s); const cut = list.filter((x) => shape(x) === my).length > 4;
    await chrome.storage.session.set({ [subKey(tab)]: { list: cut ? list.filter((x) => shape(x) !== my) : list.slice(-40), parts: cut ? [...parts, my].slice(-40) : parts } });
  }).catch(() => {});
}
const lists = new Map(), busy = new Set(); // yayın adresi -> listesinden okunanlar; sayfanın içinden okunmakta olanlar
const LIVE = 1e9; // canlı yayının süresi
/** Yayının listesi: ana liste mi (bütün kaliteler) yoksa tek kalitenin mi, kaç saniye sürüyor, içinde hangi listeler geçiyor? */
async function readList(m, tab) {
  const get = async (u, modes) => { for (const credentials of modes) try { const r = await fetch(u, { credentials, signal: AbortSignal.timeout(4000) }), t = await r.text(); if (r.ok && /#EXTM3U|<MPD/.test(t)) return [t, r.url]; } catch {} return null; };
  let x = await get(m.url, ['include']);
  if (!x) { // sunucu çoğu kez Referer ister, onu da yalnızca sayfanın kendisi gönderebilir
    busy.add(m.url); setTimeout(() => busy.delete(m.url), 9000);
    x = (await chrome.scripting.executeScript({ target: { tabId: tab, ...(m.doc ? { documentIds: [m.doc] } : { frameIds: [m.frame] }) }, injectImmediately: true, func: get, args: [m.url, ['same-origin', 'include']] }).catch(() => [{}]))[0].result;
  }
  if (!x) return /\.mpd$/i.test(bare(m.url)) ? { master: true } : { bad: true };
  const [t, base] = x, at = (u) => { try { return bare(new URL(u.trim(), base).href); } catch { return ''; } }, d = /mediaPresentationDuration="P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?"/.exec(t);
  if (/<MPD/.test(t)) return { master: true, dur: d ? (+d[1] || 0) * 86400 + (+d[2] || 0) * 3600 + (+d[3] || 0) * 60 + (+d[4] || 0) : 0 };
  if (/#EXT-X-STREAM-INF/.test(t)) return { master: true, parts: [...(t.match(/^[^#\s].*$/gm) || []).map(at), ...[...t.matchAll(/URI="([^"]+)"/g)].map((u) => at(u[1]))].slice(0, 100) };
  return { master: false, dur: /#EXT-X-ENDLIST/.test(t) ? [...t.matchAll(/#EXTINF:([\d.]+)/g)].reduce((n, e) => n + Number(e[1]), 0) : LIVE };
}
/** Yalnızca gerekince okunur: her yayını hemen okumak canlı yayında sunucuya iki kat istek demekti. Takılan sunucu menüyü bekletmez, listesi bilinmez kalır. */
async function look(m, tab) {
  if (!m.stream) return m;
  if (!lists.has(m.url)) { lists.set(m.url, readList(m, tab).catch(() => ({})).then((x) => { if (!('master' in x)) lists.delete(m.url); return x; })); if (lists.size > 200) lists.delete(lists.keys().next().value); }
  return { ...m, ...(await Promise.race([lists.get(m.url), new Promise((r) => setTimeout(r, 2500))])) };
}
const sent = new Map(), hops = new Map(); // istek kimliği -> tarayıcının gönderdiği Referer (yayın sunucuları çoğu kez bunu denetler), yönlendirilmeden önceki adres
chrome.webRequest.onSendHeaders.addListener((d) => {
  const h = d.tabId >= 0 && (d.requestHeaders || []).find((x) => x.name.toLowerCase() === 'referer');
  if (h) { sent.set(d.requestId, h.value); if (sent.size > 400) sent.delete(sent.keys().next().value); }
}, { urls: WEB, types: TYPES }, ['requestHeaders', 'extraHeaders']);
const nameOf = (u) => { const n = bare(u).split('/').pop() || ''; try { return decodeURIComponent(n).slice(0, 120); } catch { return n.slice(0, 120); } };
chrome.webRequest.onHeadersReceived.addListener((d) => {
  const referer = sent.get(d.requestId) || (httpUrl(d.initiator) ? d.initiator + '/' : ''); sent.delete(d.requestId);
  const start = hops.get(d.requestId) || d.url; hops.delete(d.requestId);
  if ([301, 302, 303, 307, 308].includes(d.statusCode)) { hops.set(d.requestId, start); if (hops.size > 400) hops.delete(hops.keys().next().value); return; }
  if (d.tabId < 0 || d.statusCode >= 400 || busy.has(start)) return;
  const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value || '']));
  const type = (h['content-type'] || '').split(';')[0], path = new URL(d.url).pathname, LIST = /\.(m3u8|mpd)$/i;
  // Yönlendirilen yayının baştaki adresi de listeyse o gönderilir: sondakinin imzası kısa sürede eskiyebilir.
  const [url, via] = LIST.test(bare(start)) ? [start, d.url] : [d.url, start], from = { url, ...(via === url ? {} : { via }), frame: d.frameId, doc: d.documentId, at: d.timeStamp }; // çerçeve numarası sayfanın ilk isteklerinde yanlış gelebiliyor, belge kimliği gelmiyor
  if (/\.(vtt|srt)$/i.test(path) || /^(text\/vtt|application\/x-subrip)$/i.test(type)) return rememberSub(d.tabId, from);
  const stream = STREAM.test(type) || LIST.test(path);
  if (!stream && !MEDIA.test(type) && (d.type !== 'media' || /^text\//i.test(type))) return; // depolama sunucuları videoya "octet-stream" diyebiliyor
  if (!stream && (/\.(ts|m4s|aac)$/i.test(path) || /mp2t|iso\.segment/i.test(type))) return; // akış parçaları
  const range = /\/(\d+)$/.exec(h['content-range'] || ''), size = Number(range ? range[1] : h['content-length']) || 0;
  if (!stream && size < 200 * 1024) return;
  remember(d.tabId, { ...from, stream, type, size, name: nameOf(url), referer, part: d.type !== 'media' }, d.documentLifecycle === 'prerender');
}, { urls: WEB, types: TYPES }, ['responseHeaders']);
/** Sayfanın içinde çalışır: belgenin en büyük videosu ve kendi istek kaydındaki yayınlar. */
function peek() {
  const moved = globalThis.LuDil?.moved || 0, all = globalThis.LuDil?.videos?.() || [...document.getElementsByTagName('video')], v = all.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0], mine = (u) => (new URL(u).origin === self.origin ? location.href.split('#')[0] : self.origin === 'null' ? '' : self.origin + '/');
  return { origin: self.origin, born: performance.getEntriesByType('navigation')[0]?.name || '', moved, on: all.some((x) => x.readyState), ...(v ? { area: v.clientWidth * v.clientHeight, src: v.currentSrc || v.src, dur: Math.min(v.duration, 1e9) } : { area: 0 }), seen: performance.getEntriesByType('resource').filter((e) => /^https?:[^?#]+\.(m3u8|mpd)([?#]|$)/i.test(e.name)).map((e) => ({ url: e.name, at: performance.timeOrigin + e.startTime, referer: mine(e.name) })).sort((a, b) => (a.at < moved) - (b.at < moved)) };
}
/**
 * Sekmede şu an geçerli olan videolar, istendikleri sırayla. Yenilenen, geri dönülen, önceden hazırlanan ya da çerçevesi değişen sayfada
 * neyin hâlâ geçerli olduğu yalnızca açık belgelerden bilinir. Sitenin kendi service worker'ının yaptığı ve eklenti yenilenmeden önceki istekler de sayfanın kaydındadır.
 */
async function media(tab) {
  const r = await Promise.race([chrome.scripting.executeScript({ target: { tabId: tab, allFrames: true }, injectImmediately: true, func: peek }), new Promise((ok) => setTimeout(ok, 1500, []))]).catch(() => []);
  const now = await found(tab), docs = new Map(r.filter((x) => x.result).map((x) => [x.documentId, { ...x.result, frame: x.frameId, doc: x.documentId }])); if (!docs.size) return { list: now, docs };
  const all = [...now, ...await stored(oldKey(tab), [])], has = (l, m) => l.some((x) => (x.url === m.url || x.via === m.url) && x.doc === m.doc);
  for (const { seen, frame, doc } of docs.values()) for (const x of seen) { const m = { ...x, frame, doc, stream: true, type: '', size: 0, name: nameOf(x.url), guess: true }; if (!has(all, m)) all.push(m); }
  let list = [], first = new Map(); for (const m of all) { const d = docs.get(m.doc); m.old = !!d && m.at < d.moved; if ((d ? !m.old || d.on : !m.doc && now.includes(m)) && !has(list, m)) list.push(m); }
  // Aynı yoldan yinelenen (canlı yayında birkaç saniyede bir) isteklerin son üçü yeter; yayının ne zaman açıldığını ilki söyler.
  list.sort((a, b) => a.at - b.at); for (const m of list) { const k = m.doc + bare(m.url); if (!first.has(k)) first.set(k, m.first ?? m.at); m.first = first.get(k); }
  list = list.filter((m, i) => !m.stream || list.slice(i + 1).filter((x) => x.stream && x.doc === m.doc && bare(x.url) === bare(m.url)).length < 3); return { list, docs };
}
/** Ana listenin içinde geçen listeler, canlı yayının her yenilemede başka sorguyla istenen listesinin öncekileri ayıklanır; adresi kendi içinden değişen sayfada (yeni bölüm) yeni yayın istenmişse öncekiler, sayfanın kaydından gelip de okunamayanlar (oynatıcı yedek sunucuya geçmiştir) da. */
const clear = (all) => all.filter((x, i) => !(x.guess && x.bad) && !((x.live || x.dur === LIVE) && all.slice(i + 1).some((m) => m.doc === x.doc && bare(m.url) === bare(x.url))) && !all.some((m) => within(x, m)) && (!x.old || !all.some((f) => f.stream && !f.old && f.doc === x.doc) || all.some((f) => !f.old && within(f, x))));
/** Açılır penceredeki liste. Yalnızca görünenler okunur, kalitelerin listesi yeniden istenmez. */
async function visible(tab) { const { list } = await media(tab), some = new Set(clear(list).slice(-24)); return clear(await Promise.all(list.map((x) => (some.has(x) ? look(x, tab) : x)))).slice(-24); }
/** Aynı sayfanın yayınlarından videoya ait olanı. dur: videonun süresi. sure: yalnızca kuşku yoksa. */
async function choose(group, dur, tab, sure) {
  const some = group.filter((m) => m.stream).slice(-24), all = some.length > 1 || some.some((m) => m.guess) ? await Promise.all(some.map((m) => look(m, tab))) : some, len = (x) => x.dur || (all.find((y) => y.dur && within(y, x)) || {}).dur || 0;
  // Reklam ile asıl video süresinden ayrılır. Uyan yoksa süresi bilinmeyen ya da canlı olan: oynatıcı canlı yayına da bir süre yazabilir.
  const good = clear(all), exact = dur > 0 ? good.filter((x) => len(x) && Math.abs(len(x) - dur) < 2 + dur / 100) : [], open = dur > 0 ? good.filter((x) => !len(x) || len(x) === LIVE) : [], list = exact.length ? exact : sure ? (good.length === 1 ? open : []) : open.length ? open : good, z = list.at(-1);
  // Süresi uyan yoksa en son açılan video. Listenin ana listesi onunla birlikte istenir; adı içinde geçmese de (yönlendirme) odur. Ana listesi olmayan yayında görüntü ve ses ayrı istenir, önce istenen görüntüdür.
  const born = (x) => x.first ?? x.at, near = (x) => good.filter((m) => Math.abs(born(x) - born(m)) < 1500), best = !z || z.master ? z : (exact.length ? exact : [z]).flatMap(near).findLast((m) => m.master && (list.includes(m) || !len(m))) || near(z).find((x) => list.includes(x));
  if (best) return good.findLast((x) => x.doc === best.doc && bare(x.url) === bare(best.url)); // imzası yenilenenin sonuncusu
  const files = sure ? [] : group.filter((m) => !m.stream && /^video/i.test(m.type)); return files.length === 1 ? files[0] : null; // dosya bütün indirilip sayfanın içinden (blob:) oynatılıyor
}
// Sayfa değişince önceki sayfanınkiler listeden çıkar; hangisinin kime ait olduğu zamanından bilinir.
chrome.tabs.onUpdated.addListener((id, c) => {
  const from = started.get(id), move = c.status === 'loading' && !!c.url; if (!move && !(c.status === 'complete' && from)) return;
  const t = from ?? Date.now() - 1000; started.delete(id); if (move) since.set(id, t);
  const write = (ok) => { chain = chain.then(async () => { const l = await found(id), list = ok(l.filter((m) => m.at >= t)); await keep(id, list, l.filter((m) => !list.some((x) => x.url === m.url && x.doc === m.doc))); }).catch(() => {}); };
  if (move && from) return write((l) => l);
  // Adres sayfanın içinden değişti, geri tuşuyla eski sayfaya dönüldü ya da sayfa yenilendi: neyin geçerli olduğunu sayfanın kendisi bilir.
  media(id).then(({ list, docs }) => write((l) => (docs.size ? [...list.filter((m) => !m.guess && !l.some((x) => x.url === m.url && x.doc === m.doc)), ...l].slice(-40) : l))); // bu arada yeniden istenenin tazesi kalır
});
chrome.tabs.onRemoved.addListener((id) => { started.delete(id); since.delete(id); chain = chain.then(() => chrome.storage.session.remove([key(id), oldKey(id), subKey(id)])).catch(() => {}); });

/** Sayfasından video çözülebilen siteler; uygulamadaki MEDIA_HOSTS ile aynıdır. */
const KNOWN = /(^|\.)(youtube(-nocookie)?\.com|youtu\.be|vimeo\.com|dailymotion\.com|twitch\.tv|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|reddit\.com|soundcloud\.com|bilibili\.com|streamable\.com|izlesene\.com|rumble\.com|odysee\.com|bandcamp\.com|mixcloud\.com|ok\.ru|vk\.com)$/i;
const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
/**
 * Gömülü oynatıcının, uygulamanın tanıdığı adresi. born: çerçevenin ilk açıldığı adres, oynatıcı sonradan kısaltmış olabilir.
 * Dailymotion kendi sayfasındaki oynatıcıya videoyu adresle bildirmez; orada doğrusu sayfanın adresidir. Gömülü tweet ve TikTok'unki gönderininkine çevrilir.
 */
function embedded(at, born, page) {
  const u = new URL(at), site = (h) => h.split('.').slice(-2).join('.');
  if (!u.search && httpUrl(born) && bare(born) === bare(at) && new URL(born).search) return born;
  if (!u.search && site(host(page)) === site(u.hostname) && /\/video\//.test(page)) return page;
  const id = u.searchParams.get('id') || ''; if (/(^|\.)twitter\.com$/.test(u.hostname) && /^\/embed\//.test(u.pathname) && /^\d+$/.test(id)) return 'https://x.com/i/status/' + id;
  const t = /(^|\.)tiktok\.com$/.test(u.hostname) && /^\/(?:embed|player)\/v\d+\/(\d+)/.exec(u.pathname); return t ? 'https://www.tiktok.com/embed/' + t[1] : at;
}
/**
 * Neyin indirileceğini seçer: bilinen sitede videonun sayfası > doğrudan dosya > yakalanan yayın > sayfanın kendisi.
 * at, doc: videonun bulunduğu çerçevenin adresi ve belgesi (gömülü oynatıcı olabilir), post: akış sayfasında videonun kendi gönderisi, url: seçenekleri gösterilmiş olan.
 * Belge verilmemişse sayfanın (sağ tıklanan çerçevenin) en büyük videosu alınır. next: bilinen sitenin sayfası okunamadı, videonun yakalanan yayını isteniyor; hangisi olduğu kesin değilse hiçbiri verilmez.
 */
async function target(tab, { src = '', post = '', at = tab.url, doc, frame, dur, on, other, url, next } = {}) {
  const framed = at !== tab.url, mine = KNOWN.test(host(at)) && !next, own = httpUrl(post) && host(post) === host(at) ? post : framed ? '' : at;
  const known = (u) => ({ url: u, stream: true, page: true, known: true, referer: framed && /(^|\.)vimeo\.com$/.test(host(at)) ? new URL(tab.url).origin + '/' : '' }); // Vimeo'nun gömülü videosu, onu gösteren siteden başkasına açılmayabilir; X ise yabancı siteyi görünce reddeder
  if (mine && own && !url) return known(own);
  const { list, docs } = await media(tab.id), whole = !doc;
  if (mine && (!url || (KNOWN.test(host(url)) && url !== src && !hit(list, url)))) return known(url || own || embedded(at, ([...docs.values()].find((d) => (doc ? d.doc === doc : d.frame === frame)) || {}).born, tab.url));
  if (whole) { const all = [...docs.values()].sort((a, b) => b.area - a.area), d = all.find((x) => frame && x.frame === frame && x.area) || all[0]; if (d && d.area) ({ doc, src, dur } = d); }
  const page = { url: tab.url, stream: true, page: true, frame, doc }; if (url) { if (hit(list, url)) return hit(list, url); if (url === page.url && url !== src) return page; }
  if (httpUrl(src)) return hit(list, src.split('#')[0]) || { url: src, stream: /\.(m3u8|mpd)$/i.test(bare(src)), size: 0, referer: at, frame, doc };
  if (on === false && other) return next ? null : page; // yakalananlar sayfada açılmış öteki videonundur
  // Başka çerçevenin yayını çoğu kez reklamındır; yalnızca aynı sitenin çerçevesi videoyu dışarıdan yönetiyor olabilir.
  const from = (docs.get(doc) || {}).origin; for (const g of [list.filter((m) => m.doc === doc), list.filter((m) => from && (docs.get(m.doc) || {}).origin === from), whole ? list : []]) { const x = await choose(g, dur, tab.id, next); if (x) return x; }
  return next ? null : page;
}
const request = async (x, tab, at = tab.url) => ({ url: x.url, referer: x.page ? x.referer || '' : x.referer || at, title: tab.title || '', userAgent: navigator.userAgent, jar: await jar(tab, x.url, at) });
/** Videonun altyazıları: önce sayfadaki <track> öğeleri, sonra sayfanın indirdiği dosyalar. Dilini ve hangisinin uyduğunu uygulama belirler. Bilinen siteninkini uygulama kendisi bulur. */
async function texts(x, tab, at = tab.url, own) {
  if (x.known) return [];
  const site = host(at).replace(/^www\./, ''), same = (u) => ('.' + host(u)).endsWith('.' + site); // çerez yalnızca sayfanın kendi sitesine gider
  const { docs } = await media(tab.id), frame = x.frame || 0, doc = x.doc || ([...docs.values()].find((d) => d.frame === frame) || {}).doc, dom = own || await chrome.tabs.sendMessage(tab.id, { t: 'tracks' }, doc ? { documentId: doc } : { frameId: frame }).catch(() => null) || [];
  const list = (await subsIn(tab.id)).list.filter((s) => !docs.size || (docs.has(s.doc) && (x.old || s.at >= docs.get(s.doc).moved))), near = list.filter((s) => s.doc === doc), seen = new Set();
  const all = [...dom, ...(near.length ? near : list).reverse()].filter((s) => s.text || (httpUrl(s.url) && !seen.has(s.url) && seen.add(s.url))).slice(0, 12);
  return Promise.all(all.map(async ({ url, text, lang, name }) => (text ? { text, lang, name } : { url, lang, name, ...(same(url) ? { cookie: await cookie(url, tab) } : {}) })));
}
async function sendMedia(x, tab, at, own) {
  const tracks = await texts(x, tab, at, own);
  return x.stream ? app('/media', { ...(await request(x, tab, at)), tracks }) : sendUrl(x.url, x.referer || at || tab.url, { title: tab.title || '', tracks }, tab);
}
/** Videonun üstündeki menü: önce seçenekler sorulur, sonra seçilen kalite pencere açılmadan indirilir. */
async function videoMenu(sender, m) {
  const tab = sender.tab, at = sender.frameId && httpUrl(sender.url) ? sender.url : tab.url, what = { ...m, at, doc: sender.documentId, frame: sender.frameId }, x = await target(tab, what);
  if (m.t === 'options') {
    const ask = async (y) => { const r = y.stream ? await app('/inspect', await request(y, tab, at), 27000) : (await ping()) && { ok: true, file: true, size: y.size }; return r && { ...r, url: y.url, next: !y.known && KNOWN.test(host(at)) }; }; // seçilince de aynısı insin, arada başka yayın gelmiş olabilir
    if (!x) return { error: 'novideo' };
    const r = await ask(x); if (!x.known || !r || !r.error || /^(drm|tools|proxy)/.test(r.error)) return r;
    const y = await target(tab, { ...what, next: true }), z = y && await ask(y); return z && !z.error ? z : r; // tanınan sitenin sayfası okunamadıysa videonun yakalanan yayını
  }
  const own = Array.isArray(m.tracks) ? m.tracks : [];
  if (!x.stream || m.quality === 'more') return sendMedia(x, tab, at, own);
  return app('/pick', { ...(await request(x, tab, at)), tracks: await texts(x, tab, at, own), quality: m.quality, ...(m.title ? { title: m.title } : {}) });
}

// ── Sağ tık menüsü ───────────────────────────────────────
let building = Promise.resolve();
function menus() {
  building = building.then(async () => {
    await LuDil.ready; await new Promise((r) => chrome.contextMenus.removeAll(r));
    for (const [id, title, contexts] of [['link', 'Lu ile indir', ['link']], ['media', 'Lu ile indir', ['image', 'video', 'audio']], ['sel', 'Seçimdeki bağlantıları Lu ile indir', ['selection']], ['all', 'Sayfadaki tüm bağlantıları Lu ile indir', ['page']], ['page', 'Sayfadaki videoyu Lu ile indir', ['page', 'video']]]) chrome.contextMenus.create({ id, title: T(title), contexts }, () => void chrome.runtime.lastError);
  }).catch(() => {});
}
chrome.runtime.onStartup.addListener(() => { ping().then(renew); }); // dil ve sürüm değişmiş olabilir
chrome.runtime.onInstalled.addListener(async () => {
  await ping(); menus();
  // Açık sekmeler yenilenmeden de çalışsın.
  for (const t of await chrome.tabs.query({ url: WEB, discarded: false })) chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['dil.js', 'content.js'] }).catch(() => {});
});
function collect(selection) {
  const sel = getSelection(), root = selection && sel.rangeCount ? sel.getRangeAt(0).cloneContents() : document, out = new Set();
  root.querySelectorAll('a[href]').forEach((a) => { try { out.add(new URL(a.getAttribute('href'), document.baseURI).href); } catch {} });
  // Seçim tek bir bağlantının içindeyse
  if (selection) { const a = sel.anchorNode && (sel.anchorNode.parentElement || {}).closest?.('a[href]'); if (a) out.add(a.href); (sel.toString().match(/https?:\/\/[^\s<>"']+/g) || []).forEach((u) => out.add(u)); }
  else document.querySelectorAll('img[src],video[src],audio[src],source[src]').forEach((e) => out.add(e.src));
  return [...out].filter((u) => /^(https?|ftp|magnet):/.test(u));
}
async function batch(tab, selection, frameId = 0) {
  let r; try { [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: collect, args: [selection] }); } catch { return { error: 'page' }; }
  const links = r.result || [], by = {}; if (!links.length) return { error: 'empty' };
  for (const u of links) { if (!httpUrl(u)) continue; const o = new URL(u).origin; if (!(o in by) && Object.keys(by).length < 60) by[o] = await cookie(u, tab); }
  return app('/batch', { links, referer: tab.url, userAgent: navigator.userAgent, cookies: by }, 8000);
}
chrome.contextMenus.onClicked.addListener(async (i, tab) => {
  let r = null; const at = i.frameId && httpUrl(i.frameUrl) ? i.frameUrl : tab.url;
  try {
    if (i.menuItemId === 'link') r = await sendUrl(i.linkUrl, at, {}, tab);
    if (i.menuItemId === 'media') r = httpUrl(i.srcUrl) ? await sendMedia({ ...hit((await media(tab.id)).list, i.srcUrl.split('#')[0]), url: i.srcUrl, frame: i.frameId, known: i.mediaType !== 'video' }, tab, at) : i.mediaType === 'image' ? { error: 'url' } : await sendMedia(await target(tab, { at, frame: i.frameId }), tab, at);
    if (i.menuItemId === 'sel') r = await batch(tab, true, i.frameId);
    if (i.menuItemId === 'all') r = await batch(tab, false, i.frameId);
    if (i.menuItemId === 'page') r = await sendMedia(await target(tab, { at, frame: i.frameId }), tab, at);
  } catch {}
  await LuDil.ready; if (!r || r.error) badge(tab.id, '!', '#8a7f7e', T(r ? 'Bu adres indirilemez' : 'Lu Downloader açık değil'));
});

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    // Sayfa içi betikten yalnızca video menüsünün istekleri ve "tarayıcıda bırak" kabul edilir.
    if (sender.tab && !sender.url.startsWith(chrome.runtime.getURL(''))) {
      if (m.t === 'leave') { leave = Date.now() + 8000; return true; }
      return ['options', 'pick'].includes(m.t) ? videoMenu(sender, m) : null;
    }
    const tab = m.tab ? await chrome.tabs.get(m.tab).catch(() => null) : null;
    if (m.t === 'state') { const p = await ping(); renew(); return { app: !!p, on: await setting('on'), video: await setting('video'), media: tab && httpUrl(tab.url) ? await visible(tab.id) : [] }; }
    if (m.t === 'toggle') { await chrome.storage.local.set({ [m.k === 'video' ? 'video' : 'on']: !!m.on }); return true; }
    if (!tab || !httpUrl(tab.url)) return { error: 'page' };
    if (m.t === 'media') return sendMedia(m.m, tab);
    if (m.t === 'page') return sendMedia(await target(tab), tab);
    if (m.t === 'all') return batch(tab, false);
  })().then(reply, () => reply(null));
  return true;
});
