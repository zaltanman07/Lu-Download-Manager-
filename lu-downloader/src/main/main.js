'use strict';
const { app, BrowserWindow, Tray, Menu, Notification, clipboard, dialog, ipcMain, nativeImage, session, powerMonitor, powerSaveBlocker, safeStorage, shell, screen, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { Manager } = require('../core/manager');
const { normalize } = require('../core/http-task');
const { Bridge } = require('../core/bridge');
const { Phone, lanAddresses } = require('../core/phone');
const { Updater } = require('./updater');
const QR = require('qrcode');
const { extractLinks, exactUrl, readEf2, kindOf, patternIn, withScheme } = require('../core/links');
const { errText } = require('../renderer/i18n');
const { extOf } = require('../core/categories');
const { dull } = require('../core/filetype');
const { CODES, decode } = require('../core/subs');
const { readJson, writeJsonAtomic, steady } = require('../core/util');

app.setName('Lu Downloader');
// Taşınabilir sürümün açılış betiğinden gelenler (build/tasinabilir.nsi): .exe'nin yeri, tıklandığı klasör, açık olana haber vermek için mi başlatıldığı. Lu'nun açtığı programlara geçmesin.
const PORTABLE = process.env.LU_TASINABILIR, telling = PORTABLE && process.env.LU_HABER, FROM = process.env.LU_KLASOR || process.cwd();
for (const k of ['LU_TASINABILIR', 'LU_HABER', 'LU_KLASOR']) delete process.env[k];
let locked = false; // taşınabilir sürümün klasörüne yazılamıyor (Program Files, yazmaya kapalı disk): veriler Windows'un olağan yerinde durur
if (PORTABLE) {
  const own = path.join(path.dirname(PORTABLE), 'Lu Downloader Veri'), probe = path.join(own, `yaz-${process.pid}`);
  try { fs.mkdirSync(own, { recursive: true }); fs.writeFileSync(probe, ''); fs.rmSync(probe, { force: true }); } catch (e) { locked = !fs.existsSync(own) || ['EPERM', 'EACCES', 'EROFS'].includes(e.code); } // yazmaya kapalı diskte mkdir "ENOENT" verir
  if (!locked) app.setPath('userData', own);
}
if (process.env.LU_DATA) app.setPath('userData', process.env.LU_DATA); // testler için
if (process.platform === 'win32') app.setAppUserModelId('com.lu.downloader');
app.commandLine.appendSwitch('enable-blink-features', 'LangAttributeAwareFormControlUI'); // saat kutuları Windows'un değil uygulamanın dilini izlesin (Türkçede "02:00 AM" yazmasın)
// Açık olan kopyaya haber verilir; ikincisi aynı kayıtlara dokunmadan hemen kapanır. Taşınabilir sürümde ikinci kopya açık olanın klasöründen çalışır (build/tasinabilir.nsi):
// haber verilecek kopya tam o an kapandıysa dosyaları siliniyordur, uygulama baştan açılır.
const startPortable = (args) => spawn(PORTABLE, ['--yeniden', ...args], { detached: true, stdio: 'ignore' }).unref();
if (!app.requestSingleInstanceLock()) app.exit(0);
else if (telling) { startPortable(process.argv.slice(1)); app.exit(0); }
else if (PORTABLE) try { fs.writeFileSync(path.join(path.dirname(process.execPath), 'acik'), ''); } catch {}
/** Çalışma klasörü bırakılır: Windows, içinden Lu'nun açıldığı klasörü (tıklanan .torrent'inkini) Lu kapanana dek sildirmez, adını da değiştirtmezdi. */
const leave = () => { if (process.platform === 'win32' && app.isPackaged) try { process.chdir(process.env.SystemRoot || 'C:\\'); } catch {} };
leave();
// Beklenmeyen bir hata indirmeleri durdurmasın: günlüğe yaz, çalışmayı sürdür.
const report = (e) => {
  try {
    const f = path.join(app.getPath('userData'), 'hatalar.txt');
    if (fs.existsSync(f) && fs.statSync(f).size > 200000) fs.renameSync(f, f + '.eski');
    fs.appendFileSync(f, `${new Date().toISOString()} ${app.getVersion()} ${(e && e.stack) || e}\n\n`);
  } catch {}
};
process.on('uncaughtException', report); process.on('unhandledRejection', report);

let win, mini, tray, m, bridge, phone, updater, secret = {}, blocker = null, naps = 0, quitting = false, again = null; // again: kapanırken yeniden açılması istendi, verilen bağlantılar burada birikir
let renewing = null; // yeni bağlantı bekleyen penceredeki indirme
let whenDone = 'none', countdown = null, lastClip = '', ownClip = '', clipSkip = 0, pendingUi = locked ? [['toast', { error: 'homeLocked' }]] : [], uiReady = false, wanted = false;
const RENDERER = path.join(__dirname, '../renderer');
const dirty = new Set(), removed = new Set();
let metaDirty = true;
const tr = () => (m.settings.language === 'auto' ? app.getLocale().startsWith('tr') : m.settings.language === 'tr');
const L = (a, b) => (tr() ? a : b);

function view(it) {
  const { headers, secret, jar, tracks, texts, extras, finalUrl, etag, lastModified, partPath, unpackTo, segments = [], ...v } = it;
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
    settings: m.settings, categories: m.categories.map((c) => ({ ...c, path: m.catDir(c) })), queues: m.queues, stats: m.stats, logins: m.logins.map(({ pass, ...l }) => ({ ...l, hasPass: !!pass })),
    toolsReady: m.tools.ready, subLangs: Object.keys(CODES), whenDone, bridge: { error: bridge.error, connected: steady() - bridge.lastSeen < 90000 }, version: app.getVersion(), locale: tr() ? 'tr' : 'en', scheduledLimit: m.scheduledLimit, offline: m.offline, quotaUntil: m.quotaUntil, update: updater.state, updateKey: !!updateToken(), phone: { on: !!phone.server, error: phone.error }, projects: m.projects.map(({ seen, ...p }) => p),
  };
}
const send = (type, data) => { if (win && !win.isDestroyed()) win.webContents.send('lu', type, data); };
/** Pencere henüz yüklenmediyse isteği bekletir. */
function ui(type, data) { showWindow(); if (uiReady) send(type, data); else pendingUi.push([type, data]); }

function tick() {
  const active = m.tasks.size;
  if (active && countdown) cancelCountdown(); // geri sayarken yeni indirme başladı
  if (active) naps = 0;
  const stay = active || (naps++ % 4 ? blocker !== null : m.needed(powerMonitor.isOnBatteryPower())); // birazdan kendiliğinden sürecek indirme varken de uyutma
  if (stay && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!stay && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  if (mini && !mini.isDestroyed()) mini.webContents.send('lu', 'mini', { speed: m.speed, active, locale: tr() ? 'tr' : 'en' });
  if (!win || win.isDestroyed()) return;
  let got = 0, total = 0, known = active > 0;
  for (const id of m.tasks.keys()) { const it = m.items.get(id); if (!it) continue; if (it.size > 0) { got += it.downloaded; total += it.size; } else known = false; }
  win.setProgressBar(!active ? -1 : known && total ? Math.min(1, got / total) : 2);
  if (!win.isVisible() || win.isMinimized()) return; // görünmezken arayüzü yorma
  send('tick', { items: [...dirty].map((id) => m.items.get(id)).filter(Boolean).map(view), removed: [...removed], speed: m.speed, history: m.history, active, ...(metaDirty ? { meta: meta() } : {}), ...(m.early ? { early: [m.early.it.id, m.early.it.downloaded, m.early.it.size] } : {}) });
  dirty.clear(); removed.clear(); metaDirty = false;
}

/** Kullanıcının yaptığı değişiklik ekranda yarım saniyelik turu beklemesin. */
let soonTimer = null;
function soon() { soonTimer ||= setTimeout(() => { soonTimer = null; tick(); }, 25); }

/** Windows'un çizdiği küçült, büyüt, kapat köşesinin renkleri: olağan ve pencere açıkken (style.css'teki .back ile aynı tona iner). */
const EDGE = '#2a2424'; // pencerenin bir piksellik kenarı; söylenmezse Windows açık renk çizer
const CORNER = [{ color: '#0d0b0b', symbolColor: '#b3a8a7' }, { color: '#070606', symbolColor: '#6b6463' }];
const dim = (on) => { if (win && process.platform !== 'darwin') win.setTitleBarOverlay(CORNER[on ? 1 : 0]); };
function createWindow() {
  const saved = readJson(path.join(app.getPath('userData'), 'window.json'), {}), area = screen.getPrimaryDisplay().workAreaSize;
  const visible = ['x', 'y', 'width', 'height'].every((k) => Number.isInteger(saved[k])) && screen.getAllDisplays().some((d) => saved.x < d.bounds.x + d.bounds.width - 80 && saved.x + saved.width > d.bounds.x + 80 && saved.y >= d.bounds.y - 10 && saved.y < d.bounds.y + d.bounds.height - 60);
  win = new BrowserWindow({
    width: Math.min(1180, area.width), height: Math.min(760, area.height), ...(visible ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : {}), minWidth: 760, minHeight: 480, show: false, backgroundColor: '#0d0b0b', accentColor: EDGE, title: 'Lu Downloader', ...(process.platform === 'win32' && app.isPackaged ? {} : { icon: path.join(__dirname, 'icon.png') }), // Windows'ta programın kendi simgesi kullanılır: içinde her ölçek için ayrı boy var
    titleBarStyle: 'hidden', ...(process.platform !== 'darwin' ? { titleBarOverlay: { ...CORNER[0], height: 43 } } : { trafficLightPosition: { x: 14, y: 15 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.setMenu(null);
  win.loadFile(path.join(RENDERER, 'index.html'));
  win.once('ready-to-show', () => { if (process.argv.includes('--hidden') && !wanted) return; if (saved.maximized) win.maximize(); win.show(); });
  win.webContents.on('render-process-gone', (_e, d) => { report('pencere kapandı: ' + d.reason); uiReady = false; if (!quitting) win.reload(); });
  win.on('close', (e) => {
    try { writeJsonAtomic(path.join(app.getPath('userData'), 'window.json'), { ...win.getNormalBounds(), maximized: win.isMaximized() }); } catch {}
    if (!quitting && m.settings.closeToTray && tray) { e.preventDefault(); win.hide(); }
  });
  win.on('session-end', () => m.hurry());
  if (process.platform === 'win32') win.hookWindowMessage(0x1a, () => { clearTimeout(barTimer); barTimer = setTimeout(readBar, 500); }); // WM_SETTINGCHANGE: Windows teması değişmiş olabilir
  for (const e of ['show', 'restore', 'maximize', 'focus']) win.on(e, soon); // gizliyken birikenler hemen görünsün, yarım saniye eski liste durmasın
  win.on('closed', () => { win = null; uiReady = false; if (!quitting && !(m.settings.closeToTray && tray)) app.quit(); });
  lockDown(win);
}
function lockDown(w) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
}
function showWindow() { if (quitting) return; wanted = true; if (!win) createWindow(); else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } }

function toggleMini(on) {
  if (!on) { if (mini && !mini.isDestroyed()) mini.close(); mini = null; return; }
  if (mini && !mini.isDestroyed()) return;
  const a = screen.getPrimaryDisplay().workArea;
  mini = new BrowserWindow({ width: 190, height: 54, x: a.x + a.width - 210, y: a.y + a.height - 74, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#0d0b0b', accentColor: EDGE, webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
  mini.loadFile(path.join(RENDERER, 'mini.html')); lockDown(mini);
}

/** Saatin yanındaki simge. Windows ekran ölçeğine uyan boyu dosyadan kendisi seçer; görev çubuğu açık renkse çizgileri koyu olan kullanılır. */
let darkBar = true, barTimer;
const trayIcon = () => (process.platform === 'win32' ? path.join(__dirname, darkBar ? 'tray.ico' : 'tray-koyu.ico') : nativeImage.createFromPath(path.join(__dirname, 'tray.png')).resize({ width: 16, height: 16 }));
/** Electron'un görev çubuğu rengi bilgisi uygulama açıkken güncellenmiyor; Windows'un kaydından okunur. */
const readBar = () => process.platform === 'win32' && execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'SystemUsesLightTheme'], { windowsHide: true }, (_e, out) => { const dark = !/0x1\b/.test(out || ''); if (dark !== darkBar) { darkBar = dark; if (tray) tray.setImage(trayIcon()); } });
function buildTray() {
  if (quitting) return;
  if (!tray) {
    try { tray = new Tray(trayIcon()); } catch { return; }
    tray.setToolTip('Lu Downloader'); tray.on('click', showWindow); readBar();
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
  if (!m.settings.clipboardWatch && !renewing) return;
  if (lastClip.length > 2e6 && ++clipSkip % 15) return; // panoda çok büyük metin varken saniyede bir okuma
  const text = await clipText();
  if (text === lastClip) return;
  lastClip = text;
  if (!text || text === ownClip || text.length > 2e6) return;
  const known = new Set(m.categories.flatMap((c) => c.exts));
  const links = (await readClip()).filter((u) => { const k = kindOf(u); return renewing || k !== 'http' || known.has(extOf(new URL(u).pathname)); });
  if (!links.length) return;
  if (renewing) return send('clip', { links }); // yeni bağlantı penceresi bekliyor
  if (win && win.isVisible() && win.isFocused()) return send('clip', { links });
  if (m.settings.notifications) notify(L('Panoda bağlantı var', 'Links on clipboard'), links.length === 1 ? links[0] : L(`${links.length} bağlantı indirilmeye hazır`, `${links.length} links ready to download`), () => ui('add', { links }));
}
const live = new Set();
function notify(title, body, click) {
  const icon = path.join(__dirname, 'icon.png'); body = body.slice(0, 200).toWellFormed();
  try {
    if (PORTABLE) { // Windows bildirimi Başlat menüsünde kısayol ister, Electron da koyar: geçici klasörü gösterir, kurulu sürümünkini de bozardı. Simgenin balonu iz bırakmaz
      if (!tray) return; tray.removeAllListeners('balloon-click'); if (click) tray.once('balloon-click', click);
      return tray.displayBalloon({ title, content: body, icon, noSound: !m.settings.sound });
    }
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: !m.settings.sound, icon });
    live.add(n); n.on('click', () => { live.delete(n); click && click(); }); n.on('close', () => live.delete(n)); n.on('failed', () => live.delete(n)); n.show();
  } catch (e) { report(e); }
}

/** Art arda bitenler bildirim yağdırmasın: ilki hemen çıkar, kalanı akış durunca tek bildirimde söylenir. */
const flow = {};
function notifyFlow(kind, title, name, many, click) {
  if (!m.settings.notifications || (win && win.isFocused())) return;
  const f = (flow[kind] ||= { n: -1 }); f.n++; clearTimeout(f.t); if (!f.n) notify(title, name, click);
  f.t = setTimeout(() => { delete flow[kind]; if (f.n > 0 && !(win && win.isFocused())) notify(title, f.n > 1 ? many(f.n) : name, f.n > 1 ? showWindow : click); }, 4000);
}

// ── Hepsi bitince ────────────────────────────────────────
// rundll32 ile çağrılınca hazırda bekletme açıksa uyutmak yerine bilgisayarı kapatıp diske yazar; bu yol her zaman uyutur
const SLEEP = "Add-Type -AssemblyName System.Windows.Forms; if (-not [Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)) { rundll32.exe powrprof.dll,SetSuspendState 0,1,0 }";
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
    if (process.platform === 'win32') act === 'shutdown' ? run('shutdown', ['/s', '/t', '5']) : run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SLEEP]);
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
  const known = new Set([...m.items.values()].filter((i) => i.kind === 'media').map((i) => i.url)); // daha önce gönderilmiş sayfa ikinci kez eklenmesin
  const all = extractLinks(text), r = m.addMany(all.slice(0, 5000).map((url) => (kindOf(url) === 'media' || known.has(url) ? { url, kind: 'media', media: { quality: q } } : { url, orVideo: q })));
  if (r.added && m.settings.notifications) notify(L('Telefondan bağlantı geldi', 'Links from your phone'), L(`${r.added} indirme eklendi`, `${r.added} download${r.added > 1 ? 's' : ''} added`), showWindow);
  return { added: r.added, duplicates: r.duplicates, failed: r.failed, rest: Math.max(0, all.length - 5000) };
}
async function startPhone() { phone.close(); if (m.settings.phoneOn) await phone.listen(m.settings.phonePort); metaDirty = true; }
function writeExtension() {
  const from = path.join(__dirname, '../../extension'), to = path.join(app.getPath('userData'), 'tarayici-eklentisi');
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    let body = fs.readFileSync(path.join(from, f));
    // Sürüm uygulamanınkiyle aynı tutulur; eklenti farkı görünce kendini klasörden yeniler.
    if (f === 'manifest.json') body = JSON.stringify({ ...JSON.parse(body), version: app.getVersion(), description: L('Tarayıcıdaki indirmeleri ve videoları Lu Downloader’a gönderir.', 'Sends browser downloads and videos to Lu Downloader.') }, null, 2);
    fs.writeFileSync(path.join(to, f), body);
  }
  fs.writeFileSync(path.join(to, 'config.json'), JSON.stringify({ port: m.settings.bridgePort, token: bridge.token }), { mode: 0o600 });
  return to;
}
/** Tarayıcıdan gelen bilgi: url -> { cookie, jar, title, tracks (sayfadaki altyazılar), at }. Yalnızca geldiği adrese gönderilir, arayüze hiç verilmez. */
const tickets = new Map(), kindIn = (url) => (tickets.get(url)?.file ? 'http' : kindOf(url));
const PLAIN = /[\x00-\x08\x0a-\x1f\x7f]/;
function keepTicket(url, { cookie, jar, title, file, tracks, head } = {}) {
  tickets.delete(url);
  tickets.set(url, { file, head: Object.fromEntries(Object.entries(head || {}).filter(([, v]) => typeof v === 'string' && v.length < 8192 && !PLAIN.test(v))), tracks: Array.isArray(tracks) ? tracks : [], cookie: typeof cookie === 'string' && !PLAIN.test(cookie) ? cookie : '', jar: Array.isArray(jar) ? jar.slice(0, 300) : [], title: String(title || '').replace(/^\(\d+\+?\)\s*/, '').trim().slice(0, 200), at: steady() });
  for (const [k, t] of tickets) { if (tickets.size <= 20000 && steady() - t.at < 72e5) break; tickets.delete(k); }
}
function withTicket(o) {
  const t = tickets.get(o.url); if (!t) return o;
  return { ...o, headers: { ...t.head, ...Object.fromEntries(Object.entries(o.headers || {}).filter(([, v]) => v)), ...(t.cookie ? { Cookie: t.cookie } : {}) }, jar: t.jar, tracks: t.tracks };
}
/** Çıplak yayın adresinin adı "master" ya da "index" olur; onun yerine sayfanın başlığı kullanılır. */
const stream = (u) => { try { return /\.(m3u8|mpd)$/i.test(new URL(u).pathname); } catch { return false; } };
function titled(url, title) {
  const m2 = /([^/]*)\.(mp4|m4v|webm|mkv|mov|flv|mp3|m4a|ogg|wav)$/i.exec(new URL(url).pathname);
  if (!title || !m2) return ''; let stem = m2[1]; try { stem = decodeURIComponent(stem); } catch {}
  return dull(stem) ? `${title}.${m2[2]}` : '';
}
async function inspectVideo(o) {
  const v = await m.inspectMedia(withTicket(o)), t = tickets.get(o.url);
  return stream(o.url) && t && t.title && !v.playlist ? { ...v, title: t.title, fixed: true } : v;
}
/** Kalite listesi uzun sürebilir: 20 sn'de yetişmezse eklenti aynı soruyu yeniden sorar. */
const inspected = new Map();
async function inspectFor(b) {
  if (!/^https?:/i.test(b.url)) throw Object.assign(new Error(), { code: 'url' });
  for (const [k, v] of inspected) if (steady() - v.at > 3e5) inspected.delete(k);
  let e = inspected.get(b.url);
  if (!e) {
    e = { at: steady() }; inspected.set(b.url, e);
    e.p = inspectVideo({ url: b.url, headers: headersOf(b) }).then((v) => ({ ok: true, title: v.title, playlist: v.playlist, count: v.entries ? v.entries.length : 0, heights: v.heights || [], audioSize: v.audioSize || 0, silent: !!v.silent }), (x) => { inspected.delete(b.url); return { ok: true, error: x.code || 'media' }; });
  }
  return Promise.race([e.p, new Promise((r) => setTimeout(() => r({ ok: true, pending: true, setup: !m.tools.ready }), 20000))]);
}
const headersOf = (b) => ({ Referer: b.referer, 'User-Agent': b.userAgent });
/** Eklentinin istekleri. b.file: tarayıcının zaten indirmeye başladığı dosya; Lu alamayacaksa reddedilir ve tarayıcı sürdürür. */
async function fromBrowser(url, b) {
  const s = m.settings, bad = (code) => Object.assign(new Error(), { code });
  if (url === '/ping') { metaDirty = true; return { ok: true, minKB: s.browserMinKB, skip: s.browserSkip, lang: tr() ? 'tr' : 'en', version: app.getVersion() }; } // "Bağlı" yazısı hemen görünsün
  if (url === '/batch') {
    const links = (Array.isArray(b.links) ? b.links : []).filter((u) => typeof u === 'string' && kindOf(u)).slice(0, 5000), by = b.cookies && typeof b.cookies === 'object' ? b.cookies : {};
    if (!links.length) return { ok: true, count: 0 };
    for (const u of links) if (/^https?:/i.test(u)) keepTicket(u, { cookie: by[new URL(u).origin] });
    ui('add', { links, headers: headersOf(b) }); return { ok: true, count: links.length };
  }
  if (!['/add', '/media', '/inspect', '/pick'].includes(url)) throw bad('path');
  b.url = String(b.url || '');
  const page = url !== '/add', kind = page ? 'media' : b.file ? 'http' : kindOf(b.url);
  if (!kind || !(page || b.file ? /^https?:/i : /^(https?|ftps?|magnet):/i).test(b.url)) throw bad('url');
  keepTicket(b.url, b);
  const t = tickets.get(b.url), headers = headersOf(b);
  if (url === '/inspect') return inspectFor(b);
  if (url === '/pick') {
    const name = stream(b.url) ? t.title : String(b.title || ''), waiting = renewing && m.items.get(renewing);
    if (waiting && waiting.kind === 'media') { ui('add', { links: [b.url], kind, headers, name }); return { ok: true }; }
    try { m.add(withTicket({ url: b.url, kind, name, keepName: stream(b.url) && !!name, headers, media: { quality: String(b.quality || 'best') } })); }
    catch (e) { if (e.code !== 'duplicate') throw e; return { ok: true, duplicate: true }; }
    return { ok: true };
  }
  let auto = '', half = null;
  if (b.file) {
    const p = await Promise.race([m.probe(b.url, withTicket({ url: b.url, headers }).headers, 'http'), new Promise((r) => setTimeout(() => r({ error: 'timeout' }), 9000).unref())]);
    // Tek kullanımlık bağlantı ikinci istekte çoğu kez dosya yerine kısa bir ileti verir (200 koduyla, JSON ya da düz metin): dosya tarayıcıda kalmalı.
    const text = (t2) => /^text\/|[/+](json|xml)\b/i.test(t2 || ''), other = p.size >= 0 ? p.size < (b.size > 0 ? b.size / 10 : s.browserMinKB * 1024) : text(p.type) && !text(b.mime);
    const why = p.error || (/html/i.test(p.type || '') && !/html/i.test(b.mime || '') ? 'webpage' : other ? 'changed' : '');
    if (why) return { ok: true, refused: why };
    if (/^(download|indir|unknown)(\.\w+)?$/i.test(b.name || '')) auto = p.name || ''; // tarayıcı adı çözememiş
    half = p.half; // yarım kalmışı varsa kullanıcı seçsin
  }
  const name = String(auto || b.name || (kind === 'http' && titled(b.url, t.title)) || '');
  const ask = () => ui('add', { links: [b.url], kind: page || b.file ? kind : undefined, headers, name });
  if (!page && [...m.items.values()].some((i) => i.url === exactUrl(b.url) && Math.abs(Date.now() - i.added) < 2000)) return { ok: true }; // çift tıklama tek indirmedir; küçük dosya ikinci tıklamaya kadar bitmiş olabilir
  if (s.confirmAdd || kind === 'media' || renewing || half) ask();
  else { try { m.add(withTicket({ url: b.url, kind, headers, name, keepName: !!name })); } catch (e) { if (e.code !== 'duplicate') throw e; ask(); } }
  return { ok: true };
}

/** Bilgisayarla birlikte başlatma. Açılışta yalnızca kayıt kaybolduysa (yeniden kurulum, taşınan klasör) yazılır; Görev Yöneticisi'nden kapatılan açılmaz. */
function atLogin(set) {
  if (!app.isPackaged) return;
  const o = { path: PORTABLE || process.execPath, args: ['--hidden'] }, on = m.settings.startWithSystem;
  try { if (set || (on && !app.getLoginItemSettings(o).openAtLogin)) app.setLoginItemSettings({ openAtLogin: on, ...o }); } catch (e) { report(e); }
}

const LINK = /^(https?|ftps?|magnet):/i, TORRENT = /\.torrent$/i;
/** Programa verilen bağlantılar ve .torrent dosyaları: bir bağlantıya ya da dosyaya tıklanınca Windows böyle verir. */
const given = (argv, cwd) => argv.slice(1).map((a) => (!LINK.test(a) && TORRENT.test(a) ? path.resolve(cwd, a) : a)).filter((a) => LINK.test(a) || (TORRENT.test(a) && fs.existsSync(a)));
function take(list) {
  const links = list.filter((a) => LINK.test(a));
  if (links.length) ui('add', { links });
  for (const f of list) if (!LINK.test(f)) api.addTorrentFile(f).catch((e) => ui('toast', { error: e.code, message: e.message }));
}

// ── Arayüzün çağırabildiği işlemler ──────────────────────
const item = (id) => { const it = m.items.get(id); if (!it) throw Object.assign(new Error(), { code: 'notfound' }); return it; };
const each = (ids, f) => { for (const id of [].concat(ids)) f(id); };
const browse = (u) => { if (!/^https?:\/\//i.test(u)) throw Object.assign(new Error(), { code: 'url' }); return shell.openExternal(u); };
const choose = async (kind, o) => { try { return await dialog[kind](win, o); } finally { leave(); } }; // Windows'un dosya penceresi çalışma klasörünü seçilen yere çevirir
const api = {
  meta: () => meta(),
  dim: (on) => dim(on), snapshot: () => { uiReady = true; renewing = null; dim(false); m.dropEarly(); const q = pendingUi; pendingUi = []; setTimeout(() => q.forEach(([a, b]) => send(a, b)), 50); dirty.clear(); return { items: [...m.items.values()].map(view), meta: meta(), history: m.history }; },
  add: (o) => m.add(withTicket(o)), addMany: (l, c) => m.addMany(l.map((x) => withTicket({ ...c, ...x })), c), probe: (u, h, k) => m.probe(u, withTicket({ url: u, headers: h }).headers, k),
  early: (u, h) => m.startEarly(withTicket({ url: u, headers: h })), dropEarly: (id) => m.dropEarly(id), inspect: (o) => inspectVideo(o),
  parse: (t) => {
    const all = String(t).split(/\r?\n/).map((x) => x.trim()).filter(Boolean), own = [...new Set(all)].filter((x) => tickets.has(x)); // tarayıcıdan gelen adres olduğu gibi kullanılır
    const lines = all.filter((x) => !tickets.has(x)).map(withScheme); const pat = lines.filter((x) => /^(https?|ftps?):\/\/\S+$/i.test(x) && patternIn(x)), patSet = new Set(pat);
    return [...own.map((url) => ({ url, kind: kindIn(url) })), ...m.extract([...pat.flatMap((p) => m.expand(p)), ...lines.filter((x) => !patSet.has(x))].join('\n')).filter((x) => !own.includes(x.url))];
  },
  clipboard: async () => (await readClip()).map((url) => ({ url, kind: kindOf(url) })),
  addTorrentFile: async (p) => { if (extOf(p) !== 'torrent') throw Object.assign(new Error(), { code: 'url' }); return m.addTorrentFile(p); },
  start: (ids) => each(ids, (i) => m.start(i)), resume: (ids) => each(ids, (i) => m.resume(i)), pause: (ids) => each(ids, (i) => m.pause(i)),
  pauseAll: () => m.pauseAll(), resumeAll: () => m.resumeAll(), redownload: (ids) => each(ids, (i) => m.redownload(i)),
  remove: (ids, files) => m.remove(ids, files), clearCompleted: () => m.clearCompleted(), move: (ids, d) => m.move(ids, d),
  update: async (ids, p) => { await Promise.all([].concat(ids).map((i) => m.update(i, p))); }, rename: (id, n) => m.rename(id, n),
  checkRenewal: (id, url, headers) => m.checkRenewal(id, url, withTicket({ url, headers }).headers), renew: (id, o) => m.renew(id, withTicket(o)), renewing: (id) => { renewing = id || null; },
  openPage: (id) => browse(item(id).headers.Referer || ''), openLink: (u) => browse(String(u)),
  setSettings: async (p) => {
    const port = m.settings.bridgePort; const s = m.setSettings(p);
    if ('startWithSystem' in p) atLogin(true);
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
  zipList: (u, h) => m.zipList(u, withTicket({ url: u, headers: h }).headers), saveProject: (o) => { const id = m.saveProject(o); m.runProject(id).catch(() => {}); return id; }, removeProject: (id) => m.removeProject(id), runProject: (id) => m.runProject(id),
  drag: (ids) => { const files = ids.map((i) => m.items.get(i)).filter((i) => i && i.path && fs.existsSync(i.path)).map((i) => i.path); if (files.length && win) win.webContents.startDrag({ file: files[0], files, icon: nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 48 }) }); },
  phoneInfo: async () => { if (!phone.server) return []; return Promise.all(lanAddresses().map(async (ip) => ({ ip: `${ip}:${phone.port}`, url: phone.url(ip), qr: await QR.toDataURL(phone.url(ip), { margin: 2, width: 420, errorCorrectionLevel: 'M' }) }))); },
  phoneWall: async () => (await phone.blocked()).map((ip) => `${ip}:${phone.port}`), phoneAllow: () => phone.allow(),
  phoneReset: () => { secret.phone = phone.token = crypto.randomBytes(24).toString('hex'); writeJsonAtomic(secretFile(), secret); },
  setUpdateKey: (k) => { const t = String(k || '').trim(); if (t && !/^[\w.~+/=-]{20,2000}$/.test(t)) throw Object.assign(new Error(), { code: 'updateAuth' }); if (t && !m.crypt) throw Object.assign(new Error(), { code: 'nocrypt' }); secret.update = t ? m.seal(t) : ''; writeJsonAtomic(secretFile(), secret); updater.reset(); metaDirty = true; if (t) updater.check(); },
  checkUpdate: () => updater.check(),
  installUpdate: async () => { if (!quitting && updater.state.status === 'ready') await shut(true); },
  updateTools: async () => { await m.tools.ensure(); await m.tools.updateYtdlp(); metaDirty = true; },
  open: async (id) => { const p = item(id).path; if (!p || !fs.existsSync(p)) throw Object.assign(new Error(), { code: 'missing' }); const busy = m.settled(id); if (busy) { const t = setTimeout(() => send('opening'), 800); await busy; clearTimeout(t); } const e = await shell.openPath(p); if (e) throw Object.assign(new Error(e), { code: 'noapp' }); },
  reveal: (id) => { const it = item(id); if (it.path && fs.existsSync(it.path)) shell.showItemInFolder(it.path); else if (fs.existsSync(it.dir)) shell.openPath(it.dir); else throw Object.assign(new Error(), { code: 'missing' }); },
  openBase: () => { fs.mkdirSync(m.settings.baseDir, { recursive: true }); return shell.openPath(m.settings.baseDir); },
  copy: (t) => { ownClip = String(t); return clipboard.writeText(ownClip); },
  edit: (n) => { if (win && ['cut', 'copy', 'paste', 'selectAll'].includes(n)) win.webContents[n](); }, // yazı kutusunun sağ tık menüsü
  pickDir: async (d) => { const r = await choose('showOpenDialog', { defaultPath: d || m.settings.baseDir, properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; },
  exportList: async () => { const r = await choose('showSaveDialog', { defaultPath: 'lu-liste.txt' }); if (r.canceled) return false; await fs.promises.writeFile(r.filePath, m.exportList()); return true; },
  importList: async () => {
    const r = await choose('showOpenDialog', { properties: ['openFile'], filters: [{ name: 'TXT, EF2, HTML', extensions: ['txt', 'ef2', 'html', 'htm', 'csv', 'md'] }] }); if (r.canceled) return null;
    if ((await fs.promises.stat(r.filePaths[0])).size > 2e7) throw Object.assign(new Error(), { code: 'big' });
    return api.readList(await fs.promises.readFile(r.filePaths[0]));
  },
  /** Liste dosyasının içeriği: düz metin, HTML ya da IDM'in listesi (oturum bilgisiyle), her kodlamada. */
  readList: (bytes) => {
    const s = decode(Buffer.from(bytes)), ef2 = readEf2(s); if (!ef2.length) return m.extract(s, s);
    return ef2.map((x) => { keepTicket(x.url, { cookie: x.cookie, head: { Referer: x.referer, 'User-Agent': x['user-agent'] } }); return { url: x.url, kind: kindOf(x.url) }; });
  },
  /** Yol kopyalanır: tarayıcının klasör penceresi gizli AppData'yı göstermediği için orada elle bulunamaz. */
  extension: async (open) => { const p = writeExtension(); if (open) await shell.openPath(p); else await clipboard.writeText(ownClip = p); return true; },
  drop: (t) => ui('add', { links: extractLinks(t, t) }), show: () => showWindow(),
  hideMini: () => { m.setSettings({ miniWindow: false }); toggleMini(false); },
};

ipcMain.handle('lu', async (e, method, args) => {
  const wc = e.sender;
  if (![win, mini].some((w) => w && !w.isDestroyed() && w.webContents === wc) || !Object.hasOwn(api, method)) return { error: { code: 'denied' } };
  try { return { value: await api[method](...(args || [])) }; }
  catch (x) { const n = /^(E[A-Z]+|UNKNOWN)$/.test(x.code) ? normalize(x) : x; return { error: { code: n.code || 'unknown', message: n.message, status: n.status } }; }
  finally { if (!['meta', 'snapshot', 'parse', 'probe', 'dim'].includes(method)) soon(); }
});

app.on('second-instance', (_e, argv, cwd) => { const list = given(argv, cwd); if (quitting) (again ||= []).push(...list); else { showWindow(); take(list); } });
app.on('activate', showWindow);
app.on('window-all-closed', () => {});
app.on('before-quit', (e) => {
  if (quitting) return;
  if (!m) { quitting = true; return; }
  e.preventDefault();
  for (const w of [win, mini]) if (w && !w.isDestroyed()) w.hide();
  shut();
});
/** Kapanış: indirmeler durur, kayıt yazılır. Bu sırada uygulama yeniden açılmak istendiyse kapanış bitince açılır; hazır güncelleme varsa önce o kurulur. */
const KEPT = () => path.join(app.getPath('userData'), 'acilis.json');
async function shut(install) {
  quitting = true; bridge.close(); phone.close(); setImmediate(() => { if (tray) tray.destroy(); tray = null; });
  await m.close().catch(report);
  if (again && again.length) try { writeJsonAtomic(KEPT(), again); } catch (e) { report(e); }
  if (install || (again && updater.state.status === 'ready')) { updater.install(); setTimeout(() => app.exit(0), 5000); return; }
  const args = process.argv.slice(1).filter((a) => !['--hidden', '--yeniden'].includes(a) && !LINK.test(a) && !TORRENT.test(a));
  if (again && PORTABLE) startPortable(args); else if (again) app.relaunch({ args });
  app.exit(0);
}

/** Eski taşınabilir sürümlerin (1.3.1 ve öncesi) Başlat menüsünde bıraktığı, silinmiş geçici klasörü gösteren kısayol. */
function sweep() {
  const lnk = path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs/Lu Downloader.lnk'), t = app.getPath('temp');
  try { const to = shell.readShortcutLink(lnk).target.toLowerCase(); if ([t, fs.realpathSync.native(t)].some((d) => to.startsWith(d.toLowerCase() + path.sep))) fs.rmSync(lnk); } catch {}
}

app.whenReady().then(async () => {
  if (PORTABLE) sweep();
  nativeTheme.themeSource = 'dark'; // arayüz hep koyu: Windows'un çizdiği pencere kenarı ve simge menüsü de öyle olsun
  const crypt = safeStorage.isEncryptionAvailable() ? { encrypt: (s) => safeStorage.encryptString(s).toString('base64'), decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')) } : null;
  Manager.PROBE = ['http://www.msftconnecttest.com/connecttest.txt', 'https://github.com/robots.txt']; // Windows'un internet yoklamasında kullandığı adres ve güncellemelerin geldiği site
  m = new Manager({ dataDir: app.getPath('userData'), downloadsDir: process.env.LU_DOWNLOADS || app.getPath('downloads'), crypt, systemProxy: (u) => session.defaultSession.resolveProxy(u) });
  m.on('change', (id) => dirty.add(id)); m.on('removed', (id) => { dirty.delete(id); removed.add(id); });
  m.on('meta', () => { metaDirty = true; buildTray(); });
  m.on('trash', (p) => shell.trashItem(p).catch(() => {}));
  m.on('tools', (p) => { send('tools', p); if (p.done) metaDirty = true; }); m.on('grab', (p) => send('grab', p));
  m.on('saveError', (e) => send('toast', { error: 'disk', message: e }));
  m.on('done', (it) => { metaDirty = true; send('done', { id: it.id, name: it.name }); notifyFlow('done', L('İndirme tamamlandı', 'Download complete'), it.name, (n) => L(`${n} dosya daha indi`, `${n} more files downloaded`), () => { if (it.path) shell.showItemInFolder(it.path); }); });
  m.on('failed', (it) => notifyFlow('failed', L('İndirme başarısız', 'Download failed'), `${it.name.length > 90 ? it.name.slice(0, 60) + '…' + it.name.slice(-25) : it.name}\n${errText(it.error, tr() ? 'tr' : 'en')}`, (n) => L(`${n} dosya daha indirilemedi`, `${n} more files failed`), showWindow));
  m.on('idle', startCountdown);
  loadSecrets();
  phone = new Phone({ token: secret.phone, lang: () => (tr() ? 'tr' : 'en'), onLinks: fromPhone, status: () => [...m.tasks.keys()].map((id) => m.items.get(id)).filter(Boolean).slice(0, 20).map((i) => ({ name: i.name, done: i.size > 0 ? Math.min(1, i.downloaded / i.size) : null })) });
  updater = new Updater({ token: updateToken, portable: !!PORTABLE, onChange: (s) => { metaDirty = true; send('update', s); if (s.status === 'ready' && m.settings.notifications && !(win && win.isFocused())) notify(L('Yeni sürüm hazır', 'Update ready'), `Lu Downloader ${s.version}`, showWindow); } });
  bridge = new Bridge({ token: secret.token, handler: fromBrowser });
  await bridge.listen(m.settings.bridgePort);
  try { writeExtension(); } catch {}
  await startPhone();
  buildTray(); if (!win) createWindow(); toggleMini(m.settings.miniWindow); atLogin();
  lastClip = await clipText();
  setInterval(tick, 500); setInterval(watchClipboard, 1000); setInterval(() => { metaDirty = true; }, 15000);
  setTimeout(() => updater.check(), 15000); setInterval(() => updater.check(), 6 * 36e5);
  const kept = readJson(KEPT(), []); fs.rm(KEPT(), { force: true }, () => {});
  take([...given(process.argv, FROM), ...(Array.isArray(kept) ? kept.filter((a) => typeof a === 'string') : [])]);
});
