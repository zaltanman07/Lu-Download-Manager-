'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const FSChunkStore = require('fs-chunk-store');
const parseTorrent = require('parse-torrent');
const { request, readBody, httpError } = require('./http');
const { normalize, onDisk } = require('./http-task');
const { LuError, sanitizeName, Unique, markWeb, sleep, steady } = require('./util');

const MAX_FILE = 20e6; // .torrent dosyası bundan büyük olamaz
let client = null, idle;
/** Torrent kalmayınca istemci kapanır: açık kalsa ağın geri kalanına (DHT) boşuna yanıt vermeyi sürdürürdü. */
function rest() { clearTimeout(idle); idle = setTimeout(() => { if (client && !client.destroyed && !client.torrents.length) client.destroy(); }, TorrentTask.IDLE); idle.unref(); }
function getClient() {
  clearTimeout(idle);
  if (!client || client.destroyed) {
    const WebTorrent = require('webtorrent'); if (!webSeeds.on) { webSeeds.on = true; webSeeds(require('webtorrent/lib/webconn').prototype); brisk(require('webtorrent/lib/torrent').prototype); neighbours(require('bittorrent-lsd').prototype); }
    require('./certs').trustSystem(); // https izleyicilerinin reddi buraya ulaşmaz
    // utp: kütüphane kopan eşe UTP ile dönüyor, onun UTP'si de saniyede 3-4 MB'ı geçemiyor (TCP 170). maxTables: aranan her torrentin adres tablosu
    // 64 KB tutar, silinenlerinki de kalır; kütüphane 1000 tanesini saklıyordu.
    client = new WebTorrent({ maxConns: 80, utp: false, dht: { maxTables: 50 } });
    for (const g of Object.values(client.throttleGroups)) { // giden eşin hız sınırlayıcısı kütüphanenin listesinde kalır, eşi ve torrentini de bellekte tutardı
      const make = g.throttle; g.throttle = (o) => { const t = make.call(g, o); t.once('pipe', (from) => from.once('close', () => g._removeThrottle(t))); return t; };
    }
    finds(client.dht); client.setMaxListeners(100); // aynı anda süren her torrent dinler
    client.on('error', () => {}); // hata ilgili torrentte ele alınır
  }
  return client;
}

/** Eş araması torrent silinse de sonuna dek sürüyor, sıradaki torrentlerinkini bekletiyordu. Süren aramalar burada durur, close() yarıda keser. */
function finds(dht) {
  const { lookup } = dht, { socket } = dht._rpc, all = (dht.finds = new Map());
  dht.lookup = (hash, cb) => {
    const key = hash.toString('hex'), had = new Set(socket.listeners('update')), end = () => { all.delete(key); stop(); if (kick) socket.off('update', kick); };
    const stop = lookup.call(dht, hash, (...a) => { if (all.get(key) === end && all.delete(key)) cb(...a); }), kick = socket.listeners('update').find((f) => !had.has(f)); all.set(key, end); return stop;
  };
}
/** Yerel ağdaki eşlerin duyurusu: kütüphane bozuk iletide hata fırlatıyor, başka torrentin eşini de bu torrente ekliyordu. */
function neighbours(P) {
  const read = P._parseAnnounce;
  P._parseAnnounce = function (m) { try { const a = read.call(this, m); if (a) a.infoHash = a.infoHash.filter((h) => h.toLowerCase() === this.infoHash); return a; } catch { return null; } };
}

/**
 * Web kaynağı: parçayı eşlerden değil siteden ister (archive.org torrentlerinde bulunur). Kütüphaneninki adresi kodlamadan yazar;
 * adında boşluk ya da Türkçe harf olan dosyada istek hiç gitmez, indirme sonsuza dek beklerdi. Proxy'yi de tanımaz.
 */
function webSeeds(P) {
  const end = P.destroy;
  P.destroy = function () { if (this.ac) this.ac.abort(); return end.call(this); };
  P.httpRequest = async function (piece, offset, length, done) {
    const t = this._torrent, from = piece * t.pieceLength + offset, to = from + length, { signal } = (this.ac ||= new AbortController()), code = (p) => p.split(/[\\/]+/).map(encodeURIComponent).join('/');
    const place = (f) => (t.files.length > 1 ? this.url.replace(/\/*$/, '/') + code(f.path) : this.url.endsWith('/') ? this.url + code(t.name) : this.url), moved = (this.moved ||= new Map()), got = (this.got ||= new Map());
    const take = async (f) => {
      const a = Math.max(from - f.offset, 0), b = Math.min(f.length, to - f.offset) - 1, url = place(f), r = await request(moved.get(url) || url, { ...t.web(), signal, headers: { Range: `bytes=${a}-${b}` } });
      if (r.res.statusCode !== 206 && !(r.res.statusCode === 200 && !a && b === f.length - 1)) { r.res.destroy(); moved.delete(url); throw httpError(r.res); }
      moved.set(url, r.url); const d = await readBody(r.res, { max: b - a + 1, idle: 30000, total: 18e5 }); if (d.length !== b - a + 1) throw new LuError('incomplete'); return d;
    };
    for (let k = 0; ; k++) try {
      const old = got.get(piece); if (old && old.n > 2 && steady() - old.at < 6e5) throw new LuError('checksum'); // sitedeki dosya torrenttekinden farklı: aynı parçayı durmadan yeniden indirme
      const all = Buffer.concat(await Promise.all(t.files.filter((f) => f.length && f.offset < to && f.offset + f.length > from).map(take)));
      got.set(piece, { n: ((old && steady() - old.at < 6e5 && old.n) || 0) + 1, at: steady() }); this.fails = 0; return this.destroyed || done(null, all);
    } catch (e) {
      // Hata veren siteye arka arkaya istek gitmesin: her seferinde iki kat, en fazla bir dakika beklenir.
      if (!this.destroyed && e.code !== 'checksum') { const now = steady(); if (!(this.until > now)) { this.fails = (this.fails || 0) + 1; this.until = now + Math.min(60000, 1000 * 2 ** this.fails); } await sleep(this.until - now, signal).catch(() => {}); }
      if (this.destroyed) return;
      if (e.code === 'checksum' || k > 3 || t.wires.length > 1) return done(e); // başka eş varsa parçayı o alsın
    }
  };
}

/**
 * Eşlere parça dağıtımı. Kütüphane gelen her 16 KB'de bütün eşler için bütün parçaları baştan tarıyordu: kalabalık ve hızlı torrentte istenecek parça
 * azalınca uygulama 18 saniye donuyor, 6 saniyelik indirme 36 saniye sürüyordu. Burada parçalar bir kez süzülür, eşler yalnızca boş yeri kalanlara ve
 * yavaş eşten alınabilecek olanlara bakar. Parça gönderen eşe hemen yenisi sorulur; bütün eşler, tur ne kadar sürdüyse onun beş katı arayla dolaşılır.
 * "Bu parça bende var" haberi de her parçada her eşe ayrı ayrı değil, saniyede beş kez toplu gider.
 */
function brisk(P) {
  const { _update: all, _updateWire: one, _onWire: join } = P, state = (t) => (t.brisk ||= { list: [], fed: new Set(), at: -1e9, gap: 0, timer: null, news: new Set(), post: null });
  const only = (t, f) => { const own = t._selections; t._selections = t.brisk.list; try { f(); } finally { t._selections = own; } };
  const sift = (t) => {
    const slow = new Set(t.wires.filter((w) => w.downloadSpeed() < 49152)), list = [];
    for (const { from, to, offset, priority } of t._selections) for (let i = from + offset, last = null; i <= to; i++) {
      const p = t.pieces[i], held = t._reservations[i]; if (!p || p._flushed) continue;
      if (p._reservations < p._chunks || (p._cancellations && p._cancellations.length) || (held && held.some((w) => slow.has(w)))) { if (last && last.to === i - 1) last.to = i; else list.push(last = { from: i, to: i, offset: 0, priority }); }
    }
    return list;
  };
  const round = (t) => { const b = t.brisk, from = performance.now(); b.timer = null; if (t.destroyed) return; b.list = sift(t); only(t, () => all.call(t)); b.at = performance.now(); b.gap = Math.max(15, 5 * (b.at - from)); };
  const tell = (t) => {
    const b = t.brisk, m = Buffer.alloc(9 * b.news.size); let o = 0; for (const i of b.news) { m[o + 3] = 5; m[o + 4] = 4; m.writeUInt32BE(i, o + 5); o += 9; }
    b.news.clear(); b.post = null; if (!t.destroyed) for (const w of t.wires) w._push(m);
  };
  P._onWire = function (w, addr) { const b = state(this); w.on('piece', () => b.fed.add(w)); w.have = (i) => { b.news.add(i); b.post ||= setTimeout(tell, 200, this); }; return join.call(this, w, addr); };
  P._update = function () {
    if (this.destroyed) return; const b = state(this); if (b.fed.size) { only(this, () => { for (const w of b.fed) one.call(this, w); }); b.fed.clear(); }
    if (b.timer) return; const left = b.at + b.gap - performance.now(); if (left > 0) b.timer = setTimeout(round, left, this); else round(this);
  };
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
    const it = this.item, ctx = this.ctx;
    it.phase = 'metadata';
    let c, t, timer, fail, paths = [], ready = false;
    // Dosyaları kendi belirlediğimiz temiz yollara yazdır.
    function store(length, o) {
      const { root, rel } = layout(o.files, o.torrent.name), top = ctx.target(it, root);
      paths = rel.map((r) => (r ? path.join(top, r) : top));
      return new FSChunkStore(length, { files: o.files.map((f, i) => ({ path: paths[i], length: f.length, offset: f.offset })), length: o.length });
    }
    const progress = () => { it.peers = t.numPeers; if (!ready) return; it.downloaded = Math.min(t.downloaded, t.length || Infinity); it.uploaded = t.uploaded; }; // denetleme bitmeden sayılan, inenden az görünür
    try {
      const source = await this.source();
      if (this.stopped) throw new LuError('aborted');
      ctx.useTorrents((c = getClient()));
      await new Promise((resolve, reject) => {
        this.cancel = () => reject(new LuError('aborted'));
        fail = (e) => reject(/duplicate/i.test(e.message) ? new LuError('duplicate', e.message, { fatal: true }) : e.code ? (/^(read|write)$/.test(e.syscall) ? onDisk(e) : normalize(e)) : new LuError('torrent', e.message, { fatal: true }));
        t = c.add(source, { path: it.dir, store }); t.web = () => ctx.httpOptions();
        t.on('error', fail); c.on('error', fail); this.pace(t); this.seek(t);
        t.on('metadata', () => {
          it.phase = 'checking'; it.infoHash = t.infoHash; it.resumable = true;
          it.name = path.basename(it.path); it.size = t.length;
          it.files = t.files.slice(0, 500).map((f, i) => ({ name: path.relative(it.dir, paths[i]), size: f.length }));
          ctx.keepTorrent(t.infoHash, t.torrentFile);
          ctx.room(it.dir, t.length - it.downloaded, t.files.reduce((n, f) => Math.max(n, f.length), 0)).catch(reject);
          ctx.onBytes(it, 0);
        });
        t.on('ready', () => { it.phase = null; ready = true; progress(); ctx.onBytes(it, 0); });
        t.on('download', (n) => ctx.onBytes(it, n));
        t.on('wire', (w) => setImmediate(() => { if (!w.peerChoking && !t.destroyed) w.emit('unchoke'); })); // eşin bağlanır bağlanmaz verdiği izni kütüphane kaçırıyor: başka eş yoksa indirme başlamazdı
        timer = setInterval(progress, 500);
        t.on('done', resolve);
      });
      const files = t.files.map((f) => f.length), info = (t.info && t.info.files) || []; this.padded = info.some((f) => /p/.test(String(f.attr || ''))); // dolgusu silinen torrent bir daha denetlenince eksik görünür
      progress(); it.downloaded = it.size;
      await this.close(t);
      for (let i = 0; i < files.length; i++) if (files[i] && (await fs.promises.stat(paths[i]).catch(() => ({}))).size !== files[i]) { it.downloaded = 0; throw new LuError('incomplete'); } // inerken silinmiş; yeniden denenince eksiği iner
      for (let i = 0; i < files.length; i++) {
        if (/p/.test(String((info[i] || {}).attr || ''))) await fs.promises.rm(paths[i], { force: true }).catch(() => {}); // parçaları hizalayan dolgu dosyası
        else if (files[i]) await markWeb(paths[i]);
        else { await fs.promises.mkdir(path.dirname(paths[i]), { recursive: true }); await fs.promises.writeFile(paths[i], '', { flag: 'a' }); } // boş dosyayı kütüphane oluşturmaz
      }
    } finally {
      clearInterval(timer); it.phase = null; it.peers = 0;
      if (fail) c.off('error', fail); rest();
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
  /**
   * Eş kalmayınca yeniden arar. Kütüphane izleyiciye ve DHT'ye 15 dakikada bir sorar: internet yokken açılan ya da ağı gidip gelen torrent o kadar beklerdi.
   * Bir kez konuşulan eşler dakikada bir, hiç eş yokken 20 saniyede bir yoklanır. Yanıt vermiş izleyiciye kendi istediği aralıktan sık sorulmaz.
   */
  seek(t) {
    const met = new Set(), here = () => Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal).map((a) => a.address).join(); let alone = 0, next = 3, n = 0, heard = false, net = here();
    t.on('wire', (w, addr) => { if (w.type !== 'tcpOutgoing') return; met.delete(addr); met.add(addr); if (met.size > 200) met.delete(met.values().next().value); });
    t.on('trackerAnnounce', () => { heard = true; });
    const timer = setInterval(() => {
      if (t.destroyed) return; const now = here(); if (now !== net) { net = now; heard = false; next = 0; } // ağ değişti: eş kalmadığı an sorulur
      if (t.numPeers) { alone = 0; if (next) next = 3; } else alone++;
      const ask = !t.numPeers && alone >= next, d = t.discovery;
      if (++n % (t.numPeers ? 12 : 4) === 0 || ask) for (const a of met) if (!t._peers[a]) { const p = t._addPeer(a, 'tcp'); if (p) p.retries = 3; } // tek deneme: kütüphanenin yineleme zincirleri birikmesin
      if (!ask || !d) return; alone = 0; next = next ? Math.min(next * 2, 60) : 3;
      if (d.dht) { d.dht._tables.remove(t.infoHash); d._dhtAnnounce(); } // bulduğu adresleri, boş kalsa da, 5 dakika saklar; silinmezse yeniden aramaz
      if (d.tracker && !heard) d.tracker.update();
    }, TorrentTask.SEEK); t.once('close', () => clearInterval(timer));
  }
  /** Bitince paylaşımı sürdürmez; dosyalar yerinde kalır. */
  close(t) { const end = t.client.dht && t.client.dht.finds.get(t.infoHash); if (end) end(); return Promise.race([new Promise((r) => t.destroy({ destroyStore: false }, r)), sleep(5000)]); }
}

TorrentTask.IDLE = 30000; TorrentTask.SEEK = 5000;
function shutdownTorrents() { return new Promise((r) => (client && !client.destroyed ? client.destroy(() => r()) : r())); }
module.exports = { TorrentTask, shutdownTorrents, readTorrent, layout, MAX_FILE };
