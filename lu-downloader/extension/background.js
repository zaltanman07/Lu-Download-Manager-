'use strict';
let cfg = null;
async function config() { if (!cfg) cfg = await (await fetch(chrome.runtime.getURL('config.json'))).json(); return cfg; }

/** Uygulamayla konuşur. Uygulama kapalıysa null döner ve tarayıcı kendi bildiği gibi indirir. */
async function app(path, body = {}, ms = 4000) {
  try {
    const c = await config();
    const r = await fetch(`http://127.0.0.1:${c.port}${path}`, { method: 'POST', headers: { 'X-Lu-Token': c.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
async function cookies(url) {
  try { return (await chrome.cookies.getAll({ url })).map((c) => `${c.name}=${c.value}`).join('; '); } catch { return ''; }
}
const enabled = async () => (await chrome.storage.local.get({ on: true })).on;
const sendUrl = async (url, referer, name) => app('/add', { url, referer, name, cookie: /^https?:/.test(url) ? await cookies(url) : '', userAgent: navigator.userAgent });

// ── İndirmeleri yakala ───────────────────────────────────
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  take(item).then((ok) => {
    suggest();
    if (ok) chrome.downloads.cancel(item.id, () => { void chrome.runtime.lastError; chrome.downloads.erase({ id: item.id }); });
  }, () => suggest());
  return true;
});
async function take(item) {
  const url = item.finalUrl || item.url;
  if (item.byExtensionId || item.incognito || !/^(https?|ftp):/i.test(url) || !(await enabled())) return false;
  const p = await app('/ping'); if (!p) return false;
  const size = item.fileSize > 0 ? item.fileSize : item.totalBytes;
  if (size > 0 && size < p.minKB * 1024) return false;
  const name = (item.filename || '').split(/[\\/]/).pop(), ext = name.split('.').pop().toLowerCase();
  if (String(p.skip || '').toLowerCase().split(/[\s,;.]+/).filter(Boolean).includes(ext)) return false;
  return !!(await sendUrl(url, item.referrer, name));
}

// ── Sayfadaki videoları bul ──────────────────────────────
const STREAM = /mpegurl|dash\+xml/i, MEDIA = /^(video|audio)\//i;
let chain = Promise.resolve();
const key = (t) => 'tab' + t;
/** Depolama yazmaları sıraya girer; aynı anda gelen yanıtlar birbirini ezmez. */
function remember(tab, m) {
  chain = chain.then(async () => {
    const k = key(tab), list = (await chrome.storage.session.get(k))[k] || [];
    if (list.some((x) => x.url === m.url)) return;
    list.push(m); if (list.length > 40) list.shift();
    await chrome.storage.session.set({ [k]: list });
    chrome.action.setBadgeBackgroundColor({ color: '#e8212e', tabId: tab }); chrome.action.setBadgeText({ text: String(list.length), tabId: tab });
  }).catch(() => {});
}
chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (d.tabId < 0 || d.statusCode >= 400) return;
  const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value || '']));
  const type = (h['content-type'] || '').split(';')[0], path = new URL(d.url).pathname;
  const stream = STREAM.test(type) || /\.(m3u8|mpd)$/i.test(path);
  if (!stream && !MEDIA.test(type)) return;
  if (!stream && (/\.(ts|m4s|aac|vtt)$/i.test(path) || /mp2t|iso\.segment/i.test(type))) return; // akış parçaları
  const range = /\/(\d+)$/.exec(h['content-range'] || ''), size = Number(range ? range[1] : h['content-length']) || 0;
  if (!stream && size < 200 * 1024) return;
  remember(d.tabId, { url: d.url, stream, type, size, name: decodeURIComponent(path.split('/').pop() || '').slice(0, 120), referer: d.initiator || '' });
}, { urls: ['http://*/*', 'https://*/*'], types: ['media', 'xmlhttprequest', 'other', 'object'] }, ['responseHeaders']);
chrome.tabs.onUpdated.addListener((id, c) => { if (c.status === 'loading' && c.url) { chrome.storage.session.remove(key(id)); chrome.action.setBadgeText({ text: '', tabId: id }).catch(() => {}); } });
chrome.tabs.onRemoved.addListener((id) => chrome.storage.session.remove(key(id)));

const sendMedia = async (m, page) => (m.stream ? app('/media', { url: m.url, referer: page, userAgent: navigator.userAgent }) : sendUrl(m.url, page));

/** Video düğmesi: doğrudan dosya > yakalanan akış > sayfanın kendisi. */
async function target(tab, src) {
  const k = key(tab.id), list = (await chrome.storage.session.get(k))[k] || [];
  const known = /(^|\.)(youtube\.com|vimeo\.com|dailymotion\.com|twitch\.tv|tiktok\.com|instagram\.com|facebook\.com|twitter\.com|x\.com|reddit\.com|bilibili\.com)$/.test(new URL(tab.url).hostname);
  if (!known && /^https?:/.test(src || '')) return { url: src, stream: /\.(m3u8|mpd)(\?|$)/i.test(src), size: (list.find((x) => x.url === src) || {}).size || 0 };
  const s = !known && list.find((x) => x.stream);
  return s || { url: tab.url, stream: true, page: true };
}
async function grabVideo(tab, src) { const m = await target(tab, src); return sendMedia(m, m.page ? '' : tab.url); }
/** Videonun üstündeki menü: önce seçenekler sorulur, sonra seçilen kalite pencere açılmadan indirilir. */
async function videoMenu(tab, m) {
  const x = await target(tab, m.src), req = { url: x.url, referer: x.page ? '' : tab.url, userAgent: navigator.userAgent };
  if (m.t === 'options') return x.stream ? app('/inspect', req, 27000) : ((await app('/ping')) ? { ok: true, file: true, size: x.size } : null);
  if (!x.stream) return sendUrl(x.url, tab.url);
  return m.quality === 'more' ? app('/media', req) : app('/pick', { ...req, quality: m.quality, title: m.title });
}

// ── Sağ tık menüsü ───────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    const add = (id, title, contexts) => chrome.contextMenus.create({ id, title, contexts });
    add('link', 'Lu ile indir', ['link']); add('media', 'Lu ile indir', ['image', 'video', 'audio']); add('sel', 'Seçimdeki bağlantıları Lu ile indir', ['selection']);
    add('all', 'Sayfadaki tüm bağlantıları Lu ile indir', ['page']); add('page', 'Sayfadaki videoyu Lu ile indir', ['page', 'video']);
  });
});
function collect(selection) {
  const sel = getSelection(), root = selection && sel.rangeCount ? sel.getRangeAt(0).cloneContents() : document, out = new Set();
  root.querySelectorAll('a[href]').forEach((a) => { try { out.add(new URL(a.getAttribute('href'), document.baseURI).href); } catch {} });
  if (selection) (sel.toString().match(/https?:\/\/[^\s<>"']+/g) || []).forEach((u) => out.add(u));
  else document.querySelectorAll('img[src],video[src],audio[src],source[src]').forEach((e) => out.add(e.src));
  return [...out].filter((u) => /^(https?|ftp|magnet):/.test(u));
}
async function batch(tab, selection, frameId = 0) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: collect, args: [selection] });
  return app('/batch', { links: r.result, referer: tab.url, userAgent: navigator.userAgent });
}
async function fail(tab, r) { if (!r && tab) { chrome.action.setBadgeBackgroundColor({ color: '#8a7f7e', tabId: tab.id }); chrome.action.setBadgeText({ text: '!', tabId: tab.id }); } return r; }
chrome.contextMenus.onClicked.addListener(async (i, tab) => {
  let r = null;
  try {
    if (i.menuItemId === 'link') r = await sendUrl(i.linkUrl, i.pageUrl);
    if (i.menuItemId === 'media') r = /^https?:/.test(i.srcUrl) ? await sendUrl(i.srcUrl, i.pageUrl) : await grabVideo(tab, i.srcUrl);
    if (i.menuItemId === 'sel') r = await batch(tab, true, i.frameId);
    if (i.menuItemId === 'all') r = await batch(tab, false, i.frameId);
    if (i.menuItemId === 'page') r = await grabVideo(tab, '');
  } catch {}
  fail(tab, r);
});
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    // Sayfa içi betikten yalnızca video menüsünün istekleri kabul edilir.
    if (sender.tab) return ['options', 'pick'].includes(m.t) ? videoMenu(sender.tab, m) : null;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (m.t === 'state') return { app: !!(await app('/ping')), on: await enabled(), media: (await chrome.storage.session.get(key(tab.id)))[key(tab.id)] || [] };
    if (m.t === 'toggle') { await chrome.storage.local.set({ on: m.on }); return true; }
    if (m.t === 'media') return sendMedia(m.m, tab.url);
    if (m.t === 'page') return grabVideo(tab, '');
    if (m.t === 'all') return batch(tab, false);
  })().then(reply, () => reply(null));
  return true;
});
