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
const bagla = async (m, hash, addr) => { const b = await until(() => m.torrentClient && m.torrentClient.torrents.find((x) => x.infoHash === hash)); void b; m.torrentClient.torrents.find((x) => x.infoHash === hash).addPeer(addr); };
const yaz = (tor, clean) => { const f = path.join(os.tmpdir(), crypto.randomUUID() + '.torrent'); fs.writeFileSync(f, tor.buf); clean(() => fs.rmSync(f, { force: true })); return f; };
module.exports = { yap, es, bagla, yaz, WebTorrent, bencode };
