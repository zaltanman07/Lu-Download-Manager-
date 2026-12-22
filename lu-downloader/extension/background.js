'use strict';
importScripts('dil.js');
const T = LuDil.T, WEB = ['http://*/*', 'https://*/*'];
const httpUrl = (u) => /^https?:/i.test(u || '');

// ── Uygulamayla konuşma ──────────────────────────────────
let cfg = null, stale = '';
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
  await chrome.storage.local.set({ renewed: v }); setTimeout(() => chrome.runtime.reload(), 1500);
}
async function cookie(url) {
  try { return (await chrome.cookies.getAll({ url })).map((c) => `${c.name}=${c.value}`).join('; '); } catch { return ''; }
}
/** Video aracı çerezleri alan adlarıyla birlikte ister. */
async function jar(...urls) {
  const out = new Map();
  for (const url of urls) if (httpUrl(url)) for (const { name, value, domain, hostOnly, path, secure, expirationDate } of await chrome.cookies.getAll({ url }).catch(() => [])) out.set([domain, path, name].join('\n'), { name, value, domain, hostOnly, path, secure, expirationDate });
  return [...out.values()];
}
const setting = async (k) => (await chrome.storage.local.get({ [k]: true }))[k];
const sendUrl = async (url, referer, more) => app('/add', { url, referer, cookie: httpUrl(url) ? await cookie(url) : '', userAgent: navigator.userAgent, ...more }, 11000);

// ── İndirmeleri yakala ───────────────────────────────────
let leave = 0; // Alt ile tıklanan indirme tarayıcıda kalır
chrome.webRequest.onBeforeRequest.addListener((d) => {
  if (d.type === 'main_frame' && d.tabId >= 0) started.set(d.tabId, d.timeStamp);
  if (d.method === 'GET') return;
  chain = chain.then(async () => { const { posts = {} } = await chrome.storage.session.get('posts'), now = Date.now(); for (const k in posts) if (now - posts[k] > 6e5) delete posts[k]; posts[d.url] = now; await chrome.storage.session.set({ posts }); }).catch(() => {});
}, { urls: WEB, types: ['main_frame', 'sub_frame'] });
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const release = () => { try { suggest(); } catch {} };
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
const key = (t) => 'tab' + t, found = async (t) => (await chrome.storage.session.get(key(t)))[key(t)] || [];
const badge = (tabId, text, color, title = '') => Promise.all([chrome.action.setBadgeBackgroundColor({ color, tabId }), chrome.action.setBadgeText({ text, tabId }), chrome.action.setTitle({ title, tabId })]).catch(() => {}); // sekme kapanmış olabilir
const started = new Map(), since = new Map(); // sekme -> son sayfa isteğinin anı, sekme -> açık sayfanın başladığı an (liste denetimi sürerken sayfa değişmiş olabilir)
function remember(tab, m) {
  chain = chain.then(async () => {
    const list = await found(tab); if (m.at < since.get(tab) || list.some((x) => x.url === m.url)) return;
    list.push(m); if (list.length > 40) list.shift();
    await chrome.storage.session.set({ [key(tab)]: list }); badge(tab, String(list.length), '#e8212e');
  }).catch(() => {});
}
/** Sayfanın indirdiği altyazı dosyaları. Adresi yalnızca rakamla ayrılan dörtten çok dosya, yayının birkaç saniyelik altyazı parçalarıdır; onlar alınmaz. */
const subKey = (t) => 'sub' + t, subsIn = async (t) => (await chrome.storage.session.get(subKey(t)))[subKey(t)] || { list: [], parts: [] };
function rememberSub(tab, s) {
  chain = chain.then(async () => {
    const { list, parts } = await subsIn(tab), shape = (u) => u.split('?')[0].replace(/\d+/g, '0'), my = shape(s.url); if (s.at < since.get(tab) || parts.includes(my) || list.some((x) => x.url === s.url)) return;
    list.push(s); const cut = list.filter((x) => shape(x.url) === my).length > 4;
    await chrome.storage.session.set({ [subKey(tab)]: { list: cut ? list.filter((x) => shape(x.url) !== my) : list.slice(-12), parts: cut ? [...parts, my].slice(-20) : parts } });
  }).catch(() => {});
}
/** Yayının ana listesi mi (bütün kaliteler), yoksa tek kalitenin listesi mi? Okunamazsa bilinmez kalır. */
async function isMaster(url) {
  if (/\.mpd$/i.test(new URL(url).pathname)) return true;
  try { const t = await (await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(5000) })).text(); return /#EXT-X-STREAM-INF/.test(t) ? true : /#EXTINF/.test(t) ? false : undefined; } catch { return undefined; }
}
const sent = new Map(); // istek kimliği -> tarayıcının gönderdiği Referer; yayın sunucuları çoğu kez bunu denetler
chrome.webRequest.onSendHeaders.addListener((d) => {
  const h = d.tabId >= 0 && (d.requestHeaders || []).find((x) => x.name.toLowerCase() === 'referer');
  if (h) { sent.set(d.requestId, h.value); if (sent.size > 400) sent.delete(sent.keys().next().value); }
}, { urls: WEB, types: TYPES }, ['requestHeaders', 'extraHeaders']);
chrome.webRequest.onHeadersReceived.addListener((d) => {
  const referer = sent.get(d.requestId) || (httpUrl(d.initiator) ? d.initiator + '/' : ''); sent.delete(d.requestId);
  if (d.tabId < 0 || d.statusCode >= 400) return;
  const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value || '']));
  const type = (h['content-type'] || '').split(';')[0], path = new URL(d.url).pathname;
  if (/\.(vtt|srt)$/i.test(path) || /^(text\/vtt|application\/x-subrip)$/i.test(type)) return rememberSub(d.tabId, { url: d.url, frame: d.frameId, at: d.timeStamp });
  const stream = STREAM.test(type) || /\.(m3u8|mpd)$/i.test(path);
  if (!stream && !MEDIA.test(type)) return;
  if (!stream && (/\.(ts|m4s|aac)$/i.test(path) || /mp2t|iso\.segment/i.test(type))) return; // akış parçaları
  const range = /\/(\d+)$/.exec(h['content-range'] || ''), size = Number(range ? range[1] : h['content-length']) || 0;
  if (!stream && size < 200 * 1024) return;
  let name = path.split('/').pop() || ''; try { name = decodeURIComponent(name); } catch {}
  const m = { url: d.url, stream, type, size, name: name.slice(0, 120), referer, frame: d.frameId, at: d.timeStamp };
  if (stream) isMaster(d.url).then((master) => remember(d.tabId, { ...m, master })); else remember(d.tabId, m);
}, { urls: WEB, types: TYPES }, ['responseHeaders']);
// Sayfa değişince önceki sayfanınkiler unutulur; hangisinin kime ait olduğu zamanından bilinir.
chrome.tabs.onUpdated.addListener((id, c) => {
  if (c.status !== 'loading' || !c.url) return;
  since.set(id, started.get(id) ?? Date.now() - 1000); started.delete(id); // sayfa isteği yoksa adres sayfanın içinden değişmiştir
  chain = chain.then(async () => { const list = (await found(id)).filter((m) => m.at >= since.get(id)); const subs = (await subsIn(id)).list.filter((s) => s.at >= since.get(id)); await chrome.storage.session.set({ [key(id)]: list, [subKey(id)]: { list: subs, parts: [] } }); badge(id, list.length ? String(list.length) : '', '#e8212e'); }).catch(() => {});
});
chrome.tabs.onRemoved.addListener((id) => { started.delete(id); since.delete(id); chain = chain.then(() => chrome.storage.session.remove([key(id), subKey(id)])).catch(() => {}); });

/** Sayfasından video çözülebilen siteler; uygulamadaki MEDIA_HOSTS ile aynıdır. */
const KNOWN = /(^|\.)(youtube(-nocookie)?\.com|youtu\.be|vimeo\.com|dailymotion\.com|twitch\.tv|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|reddit\.com|soundcloud\.com|bilibili\.com|streamable\.com|izlesene\.com|rumble\.com|odysee\.com|bandcamp\.com|mixcloud\.com|ok\.ru|vk\.com)$/i;
const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
/**
 * Neyin indirileceğini seçer: bilinen sitede videonun sayfası > doğrudan dosya > yakalanan yayın > sayfanın kendisi.
 * at: videonun bulunduğu çerçevenin adresi (gömülü oynatıcı olabilir), post: akış sayfasında videonun kendi gönderisi.
 */
async function target(tab, { src = '', post = '', at = tab.url, frame } = {}) {
  const known = KNOWN.test(host(at)), list = await found(tab.id);
  if (known) return { url: httpUrl(post) && host(post) === host(at) ? post : at, stream: true, page: true, known };
  if (httpUrl(src)) return { url: src, stream: /\.(m3u8|mpd)(\?|$)/i.test(src), size: (list.find((x) => x.url === src) || {}).size || 0, referer: at, frame };
  const all = list.filter((x) => x.stream), own = all.filter((x) => x.frame === frame), pick = own.length ? own : all;
  return pick.findLast((x) => x.master) || pick.find((x) => x.master !== false) || pick[0] || { url: tab.url, stream: true, page: true, frame };
}
const request = async (x, tab, at = tab.url) => ({ url: x.url, referer: x.page ? '' : x.referer || at, title: tab.title || '', userAgent: navigator.userAgent, jar: await jar(x.url, at) });
/** Videonun altyazıları: önce sayfadaki <track> öğeleri, sonra sayfanın indirdiği dosyalar. Dilini ve hangisinin uyduğunu uygulama belirler. Bilinen siteninkini uygulama kendisi bulur. */
async function texts(x, tab, at = tab.url, own) {
  if (x.known) return [];
  const site = host(at).replace(/^www\./, ''), same = (u) => ('.' + host(u)).endsWith('.' + site); // çerez yalnızca sayfanın kendi sitesine gider
  const frame = x.frame || 0, dom = own || await chrome.tabs.sendMessage(tab.id, { t: 'tracks' }, { frameId: frame }).catch(() => null) || [];
  const { list } = await subsIn(tab.id), near = list.filter((s) => s.frame === frame), seen = new Set();
  const all = [...dom, ...(near.length ? near : list).reverse()].filter((s) => s.text || (httpUrl(s.url) && !seen.has(s.url) && seen.add(s.url))).slice(0, 12);
  return Promise.all(all.map(async ({ url, text, lang, name }) => (text ? { text, lang, name } : { url, lang, name, ...(same(url) ? { cookie: await cookie(url) } : {}) })));
}
async function sendMedia(x, tab, at, own) {
  const tracks = await texts(x, tab, at, own);
  return x.stream ? app('/media', { ...(await request(x, tab, at)), tracks }) : sendUrl(x.url, x.referer || at || tab.url, { title: tab.title || '', tracks });
}
/** Videonun üstündeki menü: önce seçenekler sorulur, sonra seçilen kalite pencere açılmadan indirilir. */
async function videoMenu(sender, m) {
  const tab = sender.tab, at = sender.frameId && httpUrl(sender.url) ? sender.url : tab.url, x = await target(tab, { src: m.src, post: m.post, at, frame: sender.frameId });
  if (m.t === 'options') return x.stream ? app('/inspect', await request(x, tab, at), 27000) : (await ping()) && { ok: true, file: true, size: x.size };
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
  const links = r.result || [], cookies = {}; if (!links.length) return { error: 'empty' };
  for (const u of links) { if (!httpUrl(u)) continue; const o = new URL(u).origin; if (!(o in cookies) && Object.keys(cookies).length < 60) cookies[o] = await cookie(u); }
  return app('/batch', { links, referer: tab.url, userAgent: navigator.userAgent, cookies }, 8000);
}
chrome.contextMenus.onClicked.addListener(async (i, tab) => {
  let r = null; const at = i.frameId && httpUrl(i.frameUrl) ? i.frameUrl : tab.url;
  try {
    if (i.menuItemId === 'link') r = await sendUrl(i.linkUrl, at);
    if (i.menuItemId === 'media') r = httpUrl(i.srcUrl) ? await sendMedia({ url: i.srcUrl, frame: i.frameId, known: i.mediaType !== 'video' }, tab, at) : i.mediaType === 'image' ? { error: 'url' } : await sendMedia(await target(tab, { at, frame: i.frameId }), tab, at);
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
    if (m.t === 'state') { const p = await ping(); renew(); return { app: !!p, on: await setting('on'), video: await setting('video'), media: tab ? await found(tab.id) : [] }; }
    if (m.t === 'toggle') { await chrome.storage.local.set({ [m.k === 'video' ? 'video' : 'on']: !!m.on }); return true; }
    if (!tab || !httpUrl(tab.url)) return { error: 'page' };
    if (m.t === 'media') return sendMedia(m.m, tab);
    if (m.t === 'page') return sendMedia(await target(tab), tab);
    if (m.t === 'all') return batch(tab, false);
  })().then(reply, () => reply(null));
  return true;
});
