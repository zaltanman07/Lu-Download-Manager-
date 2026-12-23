'use strict';
const http = require('http'); const crypto = require('crypto'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { Manager } = require('../src/core/manager');

const DATA = crypto.randomBytes(12 * 1024 * 1024 + 137);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Davranışı değiştirilebilen test sunucusu. */
async function server(cfg = {}) {
  const st = { hits: 0, sockets: 0, open: 0, busy: 0, peak: 0, ranges: [], headers: [], data: DATA, etag: '"v1"', ...cfg };
  const srv = http.createServer((q, r) => {
    st.hits++; st.headers.push(q.headers);
    if (st.route && st.route(q, r, st)) return;
    const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
    if (m && st.ranges.push(m[0]) && st.maxConn && st.open >= st.maxConn) { r.writeHead(503); return r.end(); }
    st.open++; st.peak = Math.max(st.peak, st.open); r.on('close', () => st.open--);
    let a = 0, b = st.data.length - 1, code = 200; const h = { ETag: st.etag, 'Content-Type': 'application/zip' };
    const stale = q.headers['if-range'] && q.headers['if-range'] !== st.etag;
    if (m && !st.noRange && !stale) { a = Number(m[1]); if (m[2]) b = Math.min(b, Number(m[2])); code = 206; h['Content-Range'] = `bytes ${a}-${b}/${st.data.length}`; }
    if (!st.chunked) h['Content-Length'] = b - a + 1;
    r.writeHead(code, { ...h, ...st.extra });
    const size = st.chunk || 65536; let p = a, busy = 1; st.busy++; const sent = () => { st.busy -= busy; busy = 0; }; r.on('close', sent); // busy: gönderecek verisi kalan yanıtlar
    const drop = st.dropEvery && st.hits % st.dropEvery === 0 ? a + 300000 : Infinity;
    const pump = () => {
      if (r.destroyed) return;
      if (p >= drop) return r.destroy();
      if (p > b) return r.end();
      if (st.left <= 0) return setTimeout(pump, 5); // left: sunucunun daha gönderebileceği bayt
      const e = Math.min(p + size, b + 1); const c = st.data.subarray(p, e); p = e; if (st.left) st.left -= c.length; if (p > b) sent();
      if (st.delay) { r.write(c); setTimeout(pump, st.delay); } else if (r.write(c)) setImmediate(pump); else r.once('drain', pump);
    };
    pump();
  });
  srv.on('connection', () => st.sockets++);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  st.url = `http://127.0.0.1:${srv.address().port}`;
  st.close = () => { srv.closeAllConnections(); srv.close(); };
  return st;
}

function manager(settings = {}, dir) {
  const root = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'lu-Çağrı ğüşİı '));
  const m = new Manager({ dataDir: path.join(root, 'data'), downloadsDir: root, crypt: { encrypt: (s) => Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s, 'base64').toString() } });
  m.root = root; m.setSettings({ autoConnections: !settings.connections, ...settings });
  return m;
}
function until(fn, ms = 20000) {
  return new Promise((ok, no) => { const t0 = Date.now(); const t = setInterval(() => { let v; try { v = fn(); } catch (e) { clearInterval(t); return no(e); } if (v) { clearInterval(t); ok(v); } else if (Date.now() - t0 > ms) { clearInterval(t); no(new Error('zaman aşımı: ' + fn)); } }, 10); });
}
/** Sıkıştırmasız küçük bir ZIP üretir. zipOf('ad', 'metin') ya da zipOf([[ad, metin, dosya kipi], …]); ad Buffer da olabilir. */
function zipOf(list, text) {
  if (!Array.isArray(list)) list = [[list, text]];
  const body = [], dir = []; let at = 0;
  for (const [name, data, mode] of list) {
    const n = Buffer.from(name), d = Buffer.from(data), crc = require('zlib').crc32(d), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt32LE(crc, 14); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(((mode || 0) << 16) >>> 0, 38); c.writeUInt32LE(at, 42);
    body.push(l, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const e = Buffer.alloc(22), len = dir.reduce((a, b) => a + b.length, 0); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(list.length, 8); e.writeUInt16LE(list.length, 10); e.writeUInt32LE(len, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...body, ...dir, e]);
}
const settle = (m, id) => until(() => ['completed', 'error'].includes(m.items.get(id).status) && !m.items.get(id).phase).then(() => m.items.get(id));
/** Verilen klasörden başka diskte geçici klasör; ikinci disk yoksa null. */
function baskaDisk(dir) {
  const dev = fs.statSync(dir).dev;
  for (const p of ['/dev/shm', 'D:\\', 'C:\\Windows\\Temp', 'C:\\']) try { if (fs.statSync(p).dev !== dev) return fs.mkdtempSync(path.join(p, 'lu-disk-')); } catch {}
  return null;
}
/** Eklenti ilk kez yüklenince tarayıcı dinleyicilerini hemen bağlamaz: sayfadaki yayını görene dek sayfa yenilenir. */
async function eklentiHazir(page, sw, url) {
  for (let i = 0; i < 40; i++) {
    await page.goto(url); await new Promise((r) => setTimeout(r, 250 + i * 25));
    if (await sw.evaluate(async () => JSON.stringify(await chrome.storage.session.get()).includes('.m3u8'))) return;
  }
  throw new Error('eklenti sayfadaki yayını görmedi: ' + JSON.stringify(await sw.evaluate(async () => [chrome.webRequest.onHeadersReceived.hasListeners(), await chrome.storage.session.get()])));
}
/** Eklentili tarayıcı. LU_TARAYICI=chrome ya da msedge: bilgisayarda kurulu gerçek tarayıcı; onlar eklentiyi komut satırından almadığı için açıldıktan sonra yüklenir. */
async function eklentili(chromium, prof, ext, { args = [], ignoreDefaultArgs = [], elle, ...o } = {}) {
  const channel = process.env.LU_TARAYICI, all = ['--no-proxy-server', ...args]; let id = '';
  const b = await chromium.launchPersistentContext(prof, channel ? { ...o, channel, headless: false, ignoreDefaultArgs: ['--disable-extensions', ...ignoreDefaultArgs], args: ['--enable-unsafe-extension-debugging', ...all] }
    : { ...o, channel: 'chromium', headless: true, ignoreDefaultArgs, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...all] });
  if (channel) console.log(`${channel} ${b.browser().version()}`);
  if (channel && elle) await elle(b); else if (channel) ({ id } = await (await b.browser().newBrowserCDPSession()).send('Extensions.loadUnpacked', { path: ext }));
  const mine = (w) => w.url().endsWith('/background.js') && w.url().includes(id);
  return { b, worker: async () => b.serviceWorkers().filter(mine).at(-1) || b.waitForEvent('serviceworker', mine) };
}
/**
 * Çekilip takılabilen disk. Çekilince klasör kaybolur, açık dosyalar hata verir, diske işlenmemiş yazılar yok olur (yerlerinde sıfır kalır).
 * araya.sync: diske işlemeden, araya.rename: ad değiştirmeden önce çağrılır.
 */
async function cekilirDisk() {
  const kok = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lu-disk-')), 'usb'), kenar = kok + '-cekili', kirli = new Map(), { open, rename } = fs.promises, d = { kok, yok: false, araya: {} };
  const hata = (syscall) => Object.assign(new Error('EIO: i/o error, ' + syscall), { code: 'EIO', syscall }), bizim = (p) => String(p).startsWith(kok + path.sep), { statfs } = fs.promises; fs.mkdirSync(kok);
  fs.promises.statfs = async (p, ...a) => (bizim(p) && !d.yok ? { bavail: 2e6, bsize: 4096 } : statfs.call(fs.promises, p, ...a)); // 8 GB boş
  fs.promises.open = async (p, ...a) => {
    const h = await open.call(fs.promises, p, ...a); if (!bizim(p)) return h; const { write, truncate, datasync } = Object.getPrototypeOf(h);
    h.write = async (b, off, len, pos) => { if (d.yok) throw hata('write'); const r = await write.call(h, b, off, len, pos); if (!kirli.has(p)) kirli.set(p, []); kirli.get(p).push([pos, r.bytesWritten]); return r; };
    h.truncate = async (n) => { if (d.yok) throw hata('ftruncate'); return d.araya.truncate ? d.araya.truncate(n, () => truncate.call(h, n)) : truncate.call(h, n); };
    h.datasync = async () => { const n = (kirli.get(p) || []).length; if (d.araya.sync) await d.araya.sync(p); if (d.yok) throw hata('fdatasync'); await datasync.call(h); if (kirli.has(p)) kirli.get(p).splice(0, n); };
    return h;
  };
  fs.promises.rename = async (a, b) => { if (bizim(a) && d.araya.rename) await d.araya.rename(a, b); if (bizim(a) && d.yok) throw hata('rename'); await rename.call(fs.promises, a, b); if (kirli.has(a)) { kirli.set(b, kirli.get(a)); kirli.delete(a); } };
  d.cek = () => { d.yok = true; fs.renameSync(kok, kenar); fs.writeFileSync(kok, ''); };
  d.tak = () => {
    for (const [p, l] of kirli) { const f = kenar + p.slice(kok.length); if (fs.existsSync(f)) { const h = fs.openSync(f, 'r+'); for (const [pos, n] of l) fs.writeSync(h, Buffer.alloc(n), 0, n, pos); fs.closeSync(h); } }
    kirli.clear(); fs.rmSync(kok); fs.renameSync(kenar, kok); d.yok = false;
  };
  d.birak = () => { Object.assign(fs.promises, { open, rename, statfs }); fs.rmSync(path.dirname(kok), { recursive: true, force: true }); }; return d;
}
module.exports = { cekilirDisk, eklentili, eklentiHazir, baskaDisk, DATA, sha, server, manager, until, settle, zipOf };
