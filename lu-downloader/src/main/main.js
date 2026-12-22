'use strict';
const { app, BrowserWindow, Tray, Menu, Notification, clipboard, dialog, ipcMain, nativeImage, session, powerSaveBlocker, safeStorage, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { Manager } = require('../core/manager');
const { Bridge } = require('../core/bridge');
const { Phone, lanAddresses } = require('../core/phone');
const { Updater } = require('./updater');
const QR = require('qrcode');
const { extractLinks, kindOf } = require('../core/links');
const { extOf } = require('../core/categories');
const { readJson, writeJsonAtomic } = require('../core/util');

app.setName('Lu Downloader');
if (process.env.PORTABLE_EXECUTABLE_DIR) app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'Lu Downloader Veri')); // taşınabilir sürüm
if (process.env.LU_DATA) app.setPath('userData', process.env.LU_DATA); // testler için
if (process.platform === 'win32') app.setAppUserModelId('com.lu.downloader');
if (!app.requestSingleInstanceLock()) app.quit();

let win, mini, tray, m, bridge, phone, updater, secret = {}, blocker = null, quitting = false;
let whenDone = 'none', countdown = null, lastClip = '', ownClip = '', pendingUi = [], uiReady = false;
const RENDERER = path.join(__dirname, '../renderer');
const dirty = new Set(), removed = new Set();
let metaDirty = true;
const tr = () => (m.settings.language === 'auto' ? app.getLocale().startsWith('tr') : m.settings.language === 'tr');
const L = (a, b) => (tr() ? a : b);

function view(it) {
  const { headers, secret, finalUrl, etag, lastModified, partPath, segments = [], ...v } = it;
  v.referer = headers.Referer || '';
  const total = it.size > 0 ? it.size : 0;
  if (it.status === 'completed') v.seg = [[0, 1]];
  else if (segments.length && total) {
    // Arayüze yalnızca indirilen aralıkların oranı gider; bitişik olanlar birleşir.
    const out = [];
    for (const g of segments) {
      if (g.p <= g.s) continue;
      const a = g.s / total, b = Math.min(g.p, g.e + 1) / total, last = out[out.length - 1];
      if (last && a - last[1] < 0.0005) last[1] = b; else out.push([a, b]);
    }
    v.seg = out.slice(0, 200);
  } else v.seg = total ? [[0, Math.min(1, it.downloaded / total)]] : [];
  const t = m.tasks.get(it.id); v.live = t && t.workers ? t.workers.size : 0;
  return v;
}
function meta() {
  return {
    settings: m.settings, categories: m.categories, queues: m.queues, stats: m.stats, logins: m.logins.map(({ pass, ...l }) => ({ ...l, hasPass: !!pass })),
    toolsReady: m.tools.ready, whenDone, bridge: { error: bridge.error, connected: Date.now() - bridge.lastSeen < 90000 }, version: app.getVersion(), locale: tr() ? 'tr' : 'en', scheduledLimit: m.scheduledLimit, quotaUntil: m.quotaUntil, update: updater.state, updateKey: !!updateToken(), phone: { on: !!phone.server, error: phone.error }, projects: m.projects.map(({ seen, ...p }) => p),
  };
}
const send = (type, data) => { if (win && !win.isDestroyed()) win.webContents.send('lu', type, data); };
/** Pencere henüz yüklenmediyse isteği bekletir. */
function ui(type, data) { showWindow(); if (uiReady) send(type, data); else pendingUi.push([type, data]); }

function tick() {
  const active = m.tasks.size;
  if (active && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!active && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  if (mini && !mini.isDestroyed()) mini.webContents.send('lu', 'mini', { speed: m.speed, active, history: m.history.slice(-40) });
  if (!win || win.isDestroyed()) return;
  let got = 0, total = 0, known = active > 0;
  for (const id of m.tasks.keys()) { const it = m.items.get(id); if (!it) continue; if (it.size > 0) { got += it.downloaded; total += it.size; } else known = false; }
  win.setProgressBar(!active ? -1 : known && total ? Math.min(1, got / total) : 2);
  if (!win.isVisible() || win.isMinimized()) return; // görünmezken arayüzü yorma
  send('tick', { items: [...dirty].map((id) => m.items.get(id)).filter(Boolean).map(view), removed: [...removed], speed: m.speed, history: m.history, active, ...(metaDirty ? { meta: meta() } : {}) });
  dirty.clear(); removed.clear(); metaDirty = false;
}

function createWindow() {
  const saved = readJson(path.join(app.getPath('userData'), 'window.json'), {});
  const visible = saved.x !== undefined && screen.getAllDisplays().some((d) => saved.x < d.bounds.x + d.bounds.width - 80 && saved.x + saved.width > d.bounds.x + 80 && saved.y >= d.bounds.y - 10 && saved.y < d.bounds.y + d.bounds.height - 60);
  win = new BrowserWindow({
    width: 1180, height: 760, ...(visible ? saved : {}), minWidth: 860, minHeight: 540, show: false, backgroundColor: '#0d0b0b', title: 'Lu Downloader', icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden', ...(process.platform !== 'darwin' ? { titleBarOverlay: { color: '#0d0b0b', symbolColor: '#b3a8a7', height: 44 } } : { trafficLightPosition: { x: 14, y: 15 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.setMenu(null);
  win.loadFile(path.join(RENDERER, 'index.html'));
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.on('close', (e) => {
    try { writeJsonAtomic(path.join(app.getPath('userData'), 'window.json'), win.getNormalBounds()); } catch {}
    if (!quitting && m.settings.closeToTray && tray) { e.preventDefault(); win.hide(); }
  });
  win.on('closed', () => { win = null; uiReady = false; if (!quitting && !(m.settings.closeToTray && tray)) app.quit(); });
  lockDown(win);
}
function lockDown(w) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
}
function showWindow() { if (!win) createWindow(); else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } }

function toggleMini(on) {
  if (!on) { if (mini && !mini.isDestroyed()) mini.close(); mini = null; return; }
  if (mini && !mini.isDestroyed()) return;
  const a = screen.getPrimaryDisplay().workArea;
  mini = new BrowserWindow({ width: 190, height: 54, x: a.x + a.width - 210, y: a.y + a.height - 74, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#0d0b0b', webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
  mini.loadFile(path.join(RENDERER, 'mini.html')); lockDown(mini);
}

function buildTray() {
  if (!tray) {
    try { tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'tray.png')).resize({ width: 16, height: 16 })); } catch { return; }
    tray.setToolTip('Lu Downloader'); tray.on('click', showWindow);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: L('Aç', 'Open'), click: showWindow },
    { label: L('Panodan indir', 'Download from clipboard'), click: () => fromClipboard() },
    { type: 'separator' },
    { label: L('Tümünü duraklat', 'Pause all'), click: () => m.pauseAll() }, { label: L('Tümünü sürdür', 'Resume all'), click: () => m.resumeAll() },
    { label: L('Hız sınırı', 'Speed limit'), type: 'checkbox', checked: m.settings.limitOn, click: (i) => m.setSettings({ limitOn: i.checked }) },
    { type: 'separator' }, { label: L('Çıkış', 'Quit'), click: () => app.quit() },
  ]));
}

// ── Pano ─────────────────────────────────────────────────
async function clipHtml() {
  try { for (const i of await clipboard.read()) if (i.types.includes('text/html')) return await (await i.getType('text/html')).text(); } catch {}
  return '';
}
const clipText = () => clipboard.readText().catch(() => '');
async function readClip() { lastClip = await clipText(); return extractLinks(lastClip, await clipHtml()); }
async function fromClipboard() { ui('add', { links: await readClip() }); }
async function watchClipboard() {
  if (!m.settings.clipboardWatch) return;
  const text = await clipText();
  if (text === lastClip) return;
  lastClip = text;
  if (!text || text === ownClip || text.length > 2e6) return;
  const known = new Set(m.categories.flatMap((c) => c.exts));
  const links = (await readClip()).filter((u) => { const k = kindOf(u); return k !== 'http' || known.has(extOf(new URL(u).pathname)); });
  if (!links.length) return;
  if (win && win.isVisible() && win.isFocused()) return send('clip', { links });
  if (m.settings.notifications) notify(L('Panoda bağlantı var', 'Links on clipboard'), links.length === 1 ? links[0] : L(`${links.length} bağlantı indirilmeye hazır`, `${links.length} links ready to download`), () => ui('add', { links }));
}
const live = new Set();
function notify(title, body, click) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body: body.slice(0, 200), silent: !m.settings.sound, icon: path.join(__dirname, 'icon.png') });
  live.add(n); n.on('click', () => { live.delete(n); click && click(); }); n.on('close', () => live.delete(n)); n.show();
}

// ── Hepsi bitince ────────────────────────────────────────
function startCountdown() {
  if (whenDone === 'none' || countdown) return;
  const act = whenDone; let left = 60;
  ui('countdown', { left, act });
  countdown = setInterval(() => {
    left--; send('countdown', { left, act });
    if (left > 0) return;
    cancelCountdown(); whenDone = 'none'; metaDirty = true;
    const run = (f, a) => execFile(f, a, () => {});
    if (act === 'quit') return app.quit();
    m.save();
    if (process.platform === 'win32') act === 'shutdown' ? run('shutdown', ['/s', '/t', '5']) : run('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
    else if (process.platform === 'darwin') run('osascript', ['-e', `tell application "System Events" to ${act === 'shutdown' ? 'shut down' : 'sleep'}`]);
    else run('systemctl', [act === 'shutdown' ? 'poweroff' : 'suspend']);
  }, 1000);
}
function cancelCountdown() { clearInterval(countdown); countdown = null; send('countdown', null); }

// ── Tarayıcı eklentisi ───────────────────────────────────
const secretFile = () => path.join(app.getPath('userData'), 'bridge.json');
function loadSecrets() {
  secret = readJson(secretFile(), {});
  const fresh = () => crypto.randomBytes(24).toString('hex');
  if (!secret.token || !secret.phone) { secret.token ||= fresh(); secret.phone ||= fresh(); writeJsonAtomic(secretFile(), secret); }
}
function updateToken() { return m.open(secret.update); }
/** Telefondan gelen metindeki bağlantıları doğrudan listeye ekler. */
function fromPhone(text, quality) {
  const q = ['best', '1080', '720', '480', 'mp3'].includes(quality) ? quality : 'best';
  const r = m.addMany(extractLinks(text).slice(0, 500).map((url) => ({ url, ...(kindOf(url) === 'media' ? { media: { quality: q } } : {}) })));
  if (r.added && m.settings.notifications) notify(L('Telefondan bağlantı geldi', 'Links from your phone'), L(`${r.added} indirme eklendi`, `${r.added} downloads added`), showWindow);
  return { added: r.added, duplicates: r.duplicates, failed: r.failed };
}
async function startPhone() { phone.close(); if (m.settings.phoneOn) await phone.listen(m.settings.phonePort); metaDirty = true; }
function writeExtension() {
  const from = path.join(__dirname, '../../extension'), to = path.join(app.getPath('userData'), 'tarayici-eklentisi');
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) fs.writeFileSync(path.join(to, f), fs.readFileSync(path.join(from, f)));
  fs.writeFileSync(path.join(to, 'config.json'), JSON.stringify({ port: m.settings.bridgePort, token: bridge.token }), { mode: 0o600 });
  return to;
}
/** Kalite listesi uzun sürebilir: 20 sn'de yetişmezse eklenti aynı soruyu yeniden sorar. */
const inspected = new Map();
async function inspectFor(b) {
  if (!/^https?:/i.test(b.url)) throw Object.assign(new Error(), { code: 'url' });
  for (const [k, v] of inspected) if (Date.now() - v.at > 3e5) inspected.delete(k);
  let e = inspected.get(b.url);
  if (!e) {
    e = { at: Date.now() }; inspected.set(b.url, e);
    e.p = m.inspectMedia({ url: b.url, headers: headersOf(b) }).then((v) => ({ ok: true, title: v.title, playlist: v.playlist, count: v.entries ? v.entries.length : 0, heights: v.heights || [], audioSize: v.audioSize || 0 }), (x) => { inspected.delete(b.url); return { ok: true, error: x.code || 'media' }; });
  }
  return Promise.race([e.p, new Promise((r) => setTimeout(() => r({ ok: true, pending: true, setup: !m.tools.ready }), 20000))]);
}
const headersOf = (b) => ({ Referer: b.referer, Cookie: b.cookie, 'User-Agent': b.userAgent });
function fromBrowser(url, b) {
  const s = m.settings;
  if (url === '/ping') return { ok: true, minKB: s.browserMinKB, skip: s.browserSkip };
  if (url === '/add' || url === '/media') {
    const kind = url === '/media' ? 'media' : kindOf(b.url);
    if (!kind || !/^(https?|ftps?|magnet):/i.test(b.url)) throw Object.assign(new Error(), { code: 'url' });
    if (s.confirmAdd || kind === 'media') ui('add', { links: [b.url], kind: url === '/media' ? 'media' : undefined, headers: headersOf(b), name: b.name || '' });
    else { try { m.add({ url: b.url, headers: headersOf(b), name: b.name, keepName: !!b.name }); } catch (e) { if (e.code !== 'duplicate') throw e; ui('add', { links: [b.url], headers: headersOf(b), name: b.name || '' }); } }
    return { ok: true };
  }
  if (url === '/inspect') return inspectFor(b);
  if (url === '/pick') {
    if (!/^https?:/i.test(b.url)) throw Object.assign(new Error(), { code: 'url' });
    try { m.add({ url: b.url, kind: 'media', name: String(b.title || ''), headers: headersOf(b), media: { quality: String(b.quality || 'best') } }); }
    catch (e) { if (e.code !== 'duplicate') throw e; return { ok: true, duplicate: true }; }
    return { ok: true };
  }
  if (url === '/batch') { ui('add', { links: (b.links || []).filter((u) => typeof u === 'string' && kindOf(u)).slice(0, 5000), headers: { Referer: b.referer, 'User-Agent': b.userAgent } }); return { ok: true }; }
  throw Object.assign(new Error(), { code: 'path' });
}

function handleArgv(argv) {
  const list = argv.slice(1).filter((a) => /^(https?|ftps?|magnet):/i.test(a));
  const tor = argv.slice(1).filter((a) => /\.torrent$/i.test(a) && !/^https?:/i.test(a) && fs.existsSync(a));
  if (list.length) ui('add', { links: list });
  for (const f of tor) api.addTorrentFile(path.resolve(f));
}

// ── Arayüzün çağırabildiği işlemler ──────────────────────
const item = (id) => { const it = m.items.get(id); if (!it) throw Object.assign(new Error(), { code: 'notfound' }); return it; };
const each = (ids, f) => { for (const id of [].concat(ids)) f(id); };
const api = {
  snapshot: () => { uiReady = true; const q = pendingUi; pendingUi = []; setTimeout(() => q.forEach(([a, b]) => send(a, b)), 50); dirty.clear(); return { items: [...m.items.values()].map(view), meta: meta(), history: m.history }; },
  add: (o) => m.add(o), addMany: (l, c) => m.addMany(l, c), probe: (u, h) => m.probe(u, h), inspect: (o) => m.inspectMedia(o),
  parse: (t) => { const lines = String(t).split(/\r?\n/).map((x) => x.trim()).filter(Boolean); const pat = lines.filter((x) => /^(https?|ftps?):\/\/\S*(\[\w+-\w+(:\d+)?\]|\{[^{}]*,[^{}]*\})\S*$/.test(x)); return m.extract([...pat.flatMap((p) => m.expand(p)), ...lines.filter((x) => !pat.includes(x))].join('\n')); },
  clipboard: async () => (await readClip()).map((url) => ({ url, kind: kindOf(url) })),
  addTorrentFile: (p) => { if (extOf(p) !== 'torrent') throw Object.assign(new Error(), { code: 'url' }); return m.add({ url: pathToFileURL(p).href, localTorrent: true, name: path.basename(p, '.torrent') }); },
  start: (ids) => each(ids, (i) => m.start(i)), resume: (ids) => each(ids, (i) => m.resume(i)), pause: (ids) => each(ids, (i) => m.pause(i)),
  pauseAll: () => m.pauseAll(), resumeAll: () => m.resumeAll(), redownload: (ids) => each(ids, (i) => m.redownload(i)),
  remove: (ids, files) => m.remove(ids, files), clearCompleted: () => m.clearCompleted(), move: (ids, d) => m.move(ids, d),
  update: (ids, p) => each(ids, (i) => m.update(i, p)), rename: (id, n) => m.rename(id, n),
  setSettings: async (p) => {
    const port = m.settings.bridgePort; const s = m.setSettings(p);
    if ('startWithSystem' in p && app.isPackaged) app.setLoginItemSettings({ openAtLogin: s.startWithSystem, args: ['--hidden'] });
    if ('miniWindow' in p) toggleMini(s.miniWindow);
    if (s.bridgePort !== port) { bridge.close(); await bridge.listen(s.bridgePort); writeExtension(); }
    if ('phoneOn' in p || 'phonePort' in p) await startPhone();
    metaDirty = true; buildTray();
  },
  setCategories: (l) => m.setCategories(l), setLogins: (l) => m.setLogins(l),
  setQueue: (q) => m.setQueue(q), removeQueue: (id) => m.removeQueue(id), setQueueActive: (id, on) => m.setQueueActive(id, on),
  setWhenDone: (v) => { whenDone = ['none', 'quit', 'sleep', 'shutdown'].includes(v) ? v : 'none'; if (whenDone === 'none') cancelCountdown(); metaDirty = true; },
  cancelCountdown: () => { cancelCountdown(); whenDone = 'none'; metaDirty = true; },
  grab: (o) => m.grab(o), stopGrab: () => m.stopGrab(),
  zipList: (u, h) => m.zipList(u, h), saveProject: (o) => { const id = m.saveProject(o); m.runProject(id).catch(() => {}); return id; }, removeProject: (id) => m.removeProject(id), runProject: (id) => m.runProject(id),
  drag: (ids) => { const files = ids.map((i) => m.items.get(i)).filter((i) => i && i.path && fs.existsSync(i.path)).map((i) => i.path); if (files.length && win) win.webContents.startDrag({ file: files[0], files, icon: nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 48 }) }); },
  phoneInfo: async () => { if (!phone.server) return []; return Promise.all(lanAddresses().map(async (ip) => ({ ip: `${ip}:${phone.port}`, url: phone.url(ip), qr: await QR.toDataURL(phone.url(ip), { margin: 2, width: 420, errorCorrectionLevel: 'M' }) }))); },
  phoneReset: () => { secret.phone = phone.token = crypto.randomBytes(24).toString('hex'); writeJsonAtomic(secretFile(), secret); },
  setUpdateKey: (k) => { const t = String(k || '').trim(); if (t && !/^[\w-]{20,255}$/.test(t)) throw Object.assign(new Error(), { code: 'updateAuth' }); if (t && !m.crypt) throw Object.assign(new Error(), { code: 'nocrypt' }); secret.update = t ? m.seal(t) : ''; writeJsonAtomic(secretFile(), secret); updater.reset(); metaDirty = true; if (t) updater.check(); },
  checkUpdate: () => updater.check(),
  installUpdate: async () => { if (updater.state.status !== 'ready') return; quitting = true; bridge.close(); phone.close(); await m.close(); updater.install(); },
  updateTools: async () => { await m.tools.ensure(); await m.tools.updateYtdlp(); metaDirty = true; },
  open: async (id) => { const p = item(id).path; if (!p || !fs.existsSync(p)) throw Object.assign(new Error(), { code: 'missing' }); const e = await shell.openPath(p); if (e) throw new Error(e); },
  reveal: (id) => { const it = item(id); if (it.path && fs.existsSync(it.path)) shell.showItemInFolder(it.path); else if (fs.existsSync(it.dir)) shell.openPath(it.dir); else throw Object.assign(new Error(), { code: 'missing' }); },
  openBase: () => { fs.mkdirSync(m.settings.baseDir, { recursive: true }); return shell.openPath(m.settings.baseDir); },
  copy: (t) => { ownClip = String(t); return clipboard.writeText(ownClip); },
  pickDir: async (d) => { const r = await dialog.showOpenDialog(win, { defaultPath: d || m.settings.baseDir, properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; },
  exportList: async () => { const r = await dialog.showSaveDialog(win, { defaultPath: 'lu-liste.txt' }); if (r.canceled) return false; await fs.promises.writeFile(r.filePath, m.exportList()); return true; },
  importList: async () => { const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'TXT, EF2, HTML', extensions: ['txt', 'ef2', 'html', 'htm', 'csv', 'md'] }] }); if (r.canceled) return null; const st = await fs.promises.stat(r.filePaths[0]); if (st.size > 2e7) throw Object.assign(new Error(), { code: 'disk' }); const s = await fs.promises.readFile(r.filePaths[0], 'utf8'); return m.extract(s, s); },
  extension: () => { const p = writeExtension(); shell.openPath(p); return p; },
  drop: (t) => ui('add', { links: extractLinks(t, t) }), show: () => showWindow(),
  hideMini: () => { m.setSettings({ miniWindow: false }); toggleMini(false); },
};

ipcMain.handle('lu', async (e, method, args) => {
  const wc = e.sender;
  if (![win, mini].some((w) => w && !w.isDestroyed() && w.webContents === wc) || !Object.hasOwn(api, method)) return { error: { code: 'denied' } };
  try { return { value: await api[method](...(args || [])) }; }
  catch (x) { return { error: { code: x.code || 'unknown', message: x.message } }; }
});

app.on('second-instance', (_e, argv) => { showWindow(); handleArgv(argv); });
app.on('activate', showWindow);
app.on('window-all-closed', () => {});
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  if (!m) return;
  e.preventDefault();
  bridge.close(); phone.close(); if (win) win.hide();
  m.close().finally(() => app.exit(0));
});

app.whenReady().then(async () => {
  const crypt = safeStorage.isEncryptionAvailable() ? { encrypt: (s) => safeStorage.encryptString(s).toString('base64'), decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')) } : null;
  m = new Manager({ dataDir: app.getPath('userData'), downloadsDir: process.env.LU_DOWNLOADS || app.getPath('downloads'), crypt, systemProxy: (u) => session.defaultSession.resolveProxy(u) });
  m.on('change', (id) => dirty.add(id)); m.on('removed', (id) => { dirty.delete(id); removed.add(id); });
  m.on('meta', () => { metaDirty = true; buildTray(); });
  m.on('trash', (p) => shell.trashItem(p).catch(() => {}));
  m.on('tools', (p) => { send('tools', p); if (p.done) metaDirty = true; }); m.on('grab', (p) => send('grab', p));
  m.on('saveError', (e) => send('toast', { error: 'disk', message: e }));
  m.on('done', (it) => { metaDirty = true; send('done', { id: it.id, name: it.name }); if (m.settings.notifications && !(win && win.isFocused())) notify(L('İndirme tamamlandı', 'Download complete'), it.name, () => { if (it.path) shell.showItemInFolder(it.path); }); });
  m.on('failed', (it) => { if (m.settings.notifications && !(win && win.isFocused())) notify(L('İndirme başarısız', 'Download failed'), it.name, showWindow); });
  m.on('idle', startCountdown);
  loadSecrets();
  phone = new Phone({ token: secret.phone, lang: () => (tr() ? 'tr' : 'en'), onLinks: fromPhone, status: () => [...m.tasks.keys()].map((id) => m.items.get(id)).filter(Boolean).slice(0, 20).map((i) => ({ name: i.name, done: i.size > 0 ? Math.min(1, i.downloaded / i.size) : null })) });
  updater = new Updater({ token: updateToken, onChange: (s) => { metaDirty = true; send('update', s); if (s.status === 'ready' && m.settings.notifications && !(win && win.isFocused())) notify(L('Yeni sürüm hazır', 'Update ready'), `Lu Downloader ${s.version}`, showWindow); } });
  bridge = new Bridge({ token: secret.token, handler: fromBrowser });
  await bridge.listen(m.settings.bridgePort);
  try { writeExtension(); } catch {}
  await startPhone();
  buildTray(); createWindow(); toggleMini(m.settings.miniWindow);
  lastClip = await clipText();
  setInterval(tick, 500); setInterval(watchClipboard, 1000); setInterval(() => { metaDirty = true; }, 15000);
  setTimeout(() => updater.check(), 15000); setInterval(() => updater.check(), 6 * 36e5);
  handleArgv(process.argv);
});
