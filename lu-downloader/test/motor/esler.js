'use strict';
// Torrent denemelerinin ortak parçaları: elle üretilen .torrent ve onu paylaşan eş
const { until, fs, tmp } = require('./ortak'); const os = require('os'), path = require('path'), crypto = require('crypto');
const WebTorrent = require('webtorrent'), bencode = require('bencode'), FS = require('fs-chunk-store');
const sha1 = (b) => crypto.createHash('sha1').update(b).digest();
/** Elle .torrent üretir: adlar olduğu gibi yazılır. */
function yap(name, files, len = 65536) {
  const all = Buffer.concat(files.map((f) => f.d)), p = []; for (let i = 0; i < all.length; i += len) p.push(sha1(all.subarray(i, i + len)));
  const info = { name, 'piece length': len, pieces: Buffer.concat(p) }; if (files.length === 1 && !files[0].path) info.length = all.length; else info.files = files.map((f) => ({ length: f.d.length, path: f.path, ...(f.attr ? { attr: f.attr } : {}) }));
  return { buf: bencode.encode({ info, 'created by': 'x' }), all, hash: sha1(bencode.encode(info)).toString('hex') };
}
/** Veriyi tek düz dosyadan paylaşan eş. UTP kapalı: kütüphane o kapıyı açamazsa eş hiç hazır olmuyor, deneme sonsuza dek bekliyordu. */
async function es(clean, tor, o = {}) {
  const dir = tmp('es-'); fs.writeFileSync(dir + '/duz', tor.all); const c = new WebTorrent({ dht: false, tracker: false, lsd: false, utp: false, ...o });
  const T = await new Promise((r, no) => { c.on('error', no); c.add(tor.buf, { path: dir, store: function (n, x) { return new FS(n, { files: [{ path: dir + '/duz', length: x.length, offset: 0 }], length: x.length }); } }, r); }); await until(() => T.done);
  clean(() => { c.destroy(); fs.rmSync(dir, { recursive: true, force: true }); }); return { addr: '127.0.0.1:' + c.torrentPort, T, c };
}
/**
 * Yerel DHT ağı: gecikmeli yanıt veren `n` düğüm, bir de onların üçte biri kadar yanıt vermeyen. Uygulamanın ilk sorduğu bilinen düğümlerin adı ilk düğümü
 * gösterir (6881); `on` kapalıyken o adlar çözülmez, internet yok gibi olur.
 */
async function dhtAgi(clean, n = 45, lag = 60) {
  const DHT = require('bittorrent-dht'), dns = require('dns'), dgram = require('dgram'), asil = dns.lookup, l = [], all = [], ag = { on: true, boot: ['127.0.0.1:6881'] };
  for (let i = 0; i < n; i++) {
    const d = new DHT({ bootstrap: false }); clean(() => d.destroy()); await new Promise((r, no) => { d.once('error', no); d.listen(i ? 0 : 6881, '127.0.0.1', r); });
    const s = d._rpc.socket.socket, send = s.send; s.send = (...a) => { setTimeout(() => { try { send.apply(s, a); } catch {} }, lag); }; l.push(d); all.push({ id: d.nodeId, host: '127.0.0.1', port: d.address().port, distance: 0 });
  }
  for (let i = 0; i < n / 3; i++) { const s = dgram.createSocket('udp4'); await new Promise((r) => s.bind(0, '127.0.0.1', r)); clean(() => s.close()); all.push({ id: crypto.randomBytes(20), host: '127.0.0.1', port: s.address().port, distance: 0 }); }
  for (const d of l) for (const x of all) if (!x.id.equals(d.nodeId)) d._rpc.nodes.add({ ...x });
  dns.lookup = (h, o, cb) => { if (!/^(router|dht)\./.test(h)) return asil(h, o, cb); if (typeof o === 'function') cb = o; setImmediate(() => (ag.on ? cb(null, '127.0.0.1', 4) : cb(Object.assign(new Error('getaddrinfo ENOTFOUND ' + h), { code: 'ENOTFOUND', syscall: 'getaddrinfo' })))); };
  clean(() => { dns.lookup = asil; }); return ag;
}
/** DHT'ye duyurulmuş eş. */
const duyuran = async (clean, tor, ag) => { const s = await es(clean, tor, { dht: { bootstrap: ag.boot } }); await until(() => s.T.discovery && s.T.discovery._dhtTimeout, 15000); return s; };
const bagla = async (m, hash, addr) => { const b = await until(() => m.torrentClient && m.torrentClient.torrents.find((x) => x.infoHash === hash)); void b; m.torrentClient.torrents.find((x) => x.infoHash === hash).addPeer(addr); };
const yaz = (tor, clean) => { const f = path.join(os.tmpdir(), crypto.randomUUID() + '.torrent'); fs.writeFileSync(f, tor.buf); clean(() => fs.rmSync(f, { force: true })); return f; };
module.exports = { yap, es, dhtAgi, duyuran, bagla, yaz, WebTorrent, bencode };
