'use strict';
const fs = require('fs');
const path = require('path');
const FSChunkStore = require('fs-chunk-store');
const parseTorrent = require('parse-torrent');
const { request, readBody, httpError } = require('./http');
const { normalize } = require('./http-task');
const { LuError, sanitizeName, Unique, markWeb, sleep } = require('./util');

const MAX_FILE = 20e6; // .torrent dosyası bundan büyük olamaz
let client = null;
function getClient() {
  if (!client || client.destroyed) {
    const WebTorrent = require('webtorrent');
    client = new WebTorrent({ maxConns: 80 });
    client.setMaxListeners(100); // aynı anda süren her torrent dinler
    client.on('error', () => {}); // hata ilgili torrentte ele alınır
  }
  return client;
}

/** .torrent içeriğini çözer; geçersizse null döner. */
function readTorrent(b) { try { const t = parseTorrent(b); return t.infoHash && t.files && t.files.length ? t : null; } catch { return null; } }

/**
 * Torrentteki dosyaların diskteki yeri. İçindeki adlara güvenilmez: klasörün dışına çıkanlar ve Windows'un
 * kabul etmediği işaretler temizlenir, temizlenince aynı olan adlar ayrılır, hepsi tek bir klasörde toplanır.
 */
function layout(files, name) {
  const root = sanitizeName(name), names = new Unique();
  const all = files.map((f) => f.path.split(/[\\/]+/).filter((p) => p && !/^\.+$/.test(p)).map(sanitizeName));
  if (all.length === 1 && all[0].length < 2) return { root, rel: [''] };
  const split = all.map((p) => { const q = p.length > 1 && p[0] === root ? p.slice(1) : p; return [path.join(...q.slice(0, 100).slice(0, -1)), q.at(-1) || 'indirme']; });
  for (const [dir] of split) names.keep(dir);
  const rel = split.map(([dir, name]) => names.take(dir, name));
  return { root, rel };
}

class TorrentTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.stopped = false; }
  stop() { this.stopped = true; if (this.cancel) this.cancel(); }

  /** Önce daha önce alınmış .torrent içeriği: yeniden başlayınca eşlerden bir daha beklenmez. */
  async source() {
    const it = this.item, kept = it.infoHash && readTorrent(await fs.promises.readFile(this.ctx.torrentFile(it.infoHash)).catch(() => null));
    if (kept) return kept;
    if (/^magnet:/i.test(it.url)) return it.url;
    let b;
    if (/^file:/i.test(it.url)) b = await fs.promises.readFile(require('url').fileURLToPath(it.url));
    else {
      const { res } = await request(it.url, this.ctx.httpOptions(it));
      if (res.statusCode >= 400) { res.destroy(); throw httpError(res); }
      b = await readBody(res, { max: MAX_FILE, idle: 30000 }).catch((e) => { throw e.code === 'big' ? new LuError('torrent', null, { fatal: true }) : e; });
    }
    const t = readTorrent(b);
    if (!t) throw new LuError('torrent', null, { fatal: true });
    return t;
  }

  async run() {
    const it = this.item, ctx = this.ctx, c = getClient();
    ctx.useTorrents(c);
    it.phase = 'metadata';
    let t, timer, fail, paths = [];
    // Dosyaları kendi belirlediğimiz temiz yollara yazdır.
    function store(length, o) {
      const { root, rel } = layout(o.files, o.torrent.name), top = ctx.target(it, root);
      paths = rel.map((r) => (r ? path.join(top, r) : top));
      return new FSChunkStore(length, { files: o.files.map((f, i) => ({ path: paths[i], length: f.length, offset: f.offset })), length: o.length });
    }
    const progress = () => { it.downloaded = Math.min(t.downloaded, t.length || Infinity); it.peers = t.numPeers; it.uploaded = t.uploaded; };
    try {
      const source = await this.source();
      if (this.stopped) throw new LuError('aborted');
      await new Promise((resolve, reject) => {
        this.cancel = () => reject(new LuError('aborted'));
        fail = (e) => reject(/duplicate/i.test(e.message) ? new LuError('duplicate', e.message, { fatal: true }) : e.code ? normalize(e) : new LuError('torrent', e.message, { fatal: true }));
        t = c.add(source, { path: it.dir, store });
        t.on('error', fail); c.on('error', fail); this.pace(t);
        t.on('metadata', () => {
          it.phase = 'checking'; it.infoHash = t.infoHash; it.resumable = true;
          it.name = path.basename(it.path); it.size = t.length;
          it.files = t.files.slice(0, 500).map((f, i) => ({ name: path.relative(it.dir, paths[i]), size: f.length }));
          ctx.keepTorrent(t.infoHash, t.torrentFile);
          ctx.room(it.dir, t.length - it.downloaded).catch(reject);
          ctx.onBytes(it, 0);
        });
        t.on('ready', () => { it.phase = null; progress(); ctx.onBytes(it, 0); });
        t.on('download', (n) => ctx.onBytes(it, n));
        timer = setInterval(progress, 500);
        t.on('done', resolve);
      });
      const files = t.files.map((f) => f.length), info = (t.info && t.info.files) || [];
      progress(); it.downloaded = it.size;
      await this.close(t);
      for (let i = 0; i < files.length; i++) {
        if (/p/.test(String((info[i] || {}).attr || ''))) await fs.promises.rm(paths[i], { force: true }).catch(() => {}); // parçaları hizalayan dolgu dosyası
        else if (files[i]) await markWeb(paths[i]);
        else { await fs.promises.mkdir(path.dirname(paths[i]), { recursive: true }); await fs.promises.writeFile(paths[i], '', { flag: 'a' }); } // boş dosyayı kütüphane oluşturmaz
      }
    } finally {
      clearInterval(timer); it.phase = null; it.peers = 0;
      if (fail) c.off('error', fail);
      if (t && !t.destroyed) { progress(); it.peers = 0; await this.close(t); }
    }
  }
  /** Bu torrentin kendi hız sınırı. Kütüphane yalnızca bütün torrentlere birden sınır koyabiliyor: eşlerden istenen parçalar sayılır. */
  pace(t) {
    const own = this.ctx.limiters[1], { _request: ask, _updateWire: look } = t;
    t._updateWire = (wire) => (own.full() ? undefined : look.call(t, wire));
    t._request = (wire, ...a) => { const n = wire.requests.length; if (own.full() || !ask.call(t, wire, ...a)) return false; if (own.rate) for (const r of wire.requests.slice(n)) own.spend(r.length); return true; };
    const timer = setInterval(() => { if (own.rate) t._update(); }, 100); t.once('close', () => clearInterval(timer));
  }
  /** Bitince paylaşımı sürdürmez; dosyalar yerinde kalır. */
  close(t) { return Promise.race([new Promise((r) => t.destroy({ destroyStore: false }, r)), sleep(5000)]); }
}

function shutdownTorrents() { return new Promise((r) => (client && !client.destroyed ? client.destroy(() => r()) : r())); }
module.exports = { TorrentTask, shutdownTorrents, readTorrent, layout, MAX_FILE };
