'use strict';
// Kalabalık torrent: her biri kendi hızında gönderen, dosyanın tamamına sahip eşler. İşlemcileri ölçümü bozmasın diye ayrı süreçte çalışır.
// node suru.js PARÇA_SAYISI PARÇA_BOYU ÖZET HIZ,HIZ,… (KB/sn)   Bütün parçalar aynıdır: içerik bellekte yer tutmaz.
const net = require('net'), crypto = require('crypto');
const parca = (len) => { const a = crypto.createHash('sha512').update('sürü').digest(), b = Buffer.alloc(len); for (let i = 0; i < len; i += 64) a.copy(b, i); return b; };
const ileti = (tur, ...l) => { const b = Buffer.concat(l.map((x) => (typeof x === 'number' ? Buffer.from([x >>> 24, x >>> 16, x >>> 8, x]) : x))), h = Buffer.alloc(5); h.writeUInt32BE(b.length + 1); h[4] = tur; return Buffer.concat([h, b]); };
module.exports = { parca, ileti };
if (require.main === module) {
  process.on('disconnect', () => process.exit()); const LAG = 25, [n, len, ozet, hizlar] = process.argv.slice(2), N = Number(n), P = parca(Number(len)), tum = Buffer.alloc(Math.ceil(N / 8), 255), portlar = []; if (N % 8) tum[tum.length - 1] = 255 << (8 - (N % 8));
  hizlar.split(',').map(Number).forEach((hiz, k, l) => {
    const s = net.createServer((c) => {
      let gelen = Buffer.alloc(0), selam = false, bos = 0; const sira = new Map(), yolla = (b, ms) => setTimeout(() => { if (!c.destroyed) c.write(b); }, ms); c.setNoDelay(true); c.on('error', () => {}); c.on('close', () => { for (const t of sira.values()) clearTimeout(t); });
      c.on('data', (d) => {
        for (gelen = Buffer.concat([gelen, d]); ;) {
          if (!selam) { if (gelen.length < 68) return; selam = true; gelen = gelen.subarray(68); yolla(Buffer.concat([Buffer.from([19]), Buffer.from('BitTorrent protocol'), Buffer.alloc(8), Buffer.from(ozet, 'hex'), Buffer.from('-LU0001-'), crypto.randomBytes(12), ileti(5, tum)]), LAG); continue; }
          const boy = gelen.length < 4 ? Infinity : gelen.readUInt32BE(0); if (gelen.length < 4 + boy) return; const m = gelen.subarray(4, 4 + boy); gelen = gelen.subarray(4 + boy);
          if (m[0] === 2) yolla(ileti(1), LAG); // ilgileniyor → izin
          else if (m[0] === 6) { const [i, o, b] = [1, 5, 9].map((x) => m.readUInt32BE(x)), now = performance.now(); bos = Math.max(bos, now) + b / hiz; sira.set(i + ':' + o, yolla(ileti(7, i, o, P.subarray(o, o + b)), bos - now + LAG)); }
          else if (m[0] === 8) clearTimeout(sira.get(m.readUInt32BE(1) + ':' + m.readUInt32BE(5)));
        }
      });
    });
    s.listen(0, '127.0.0.1', () => { portlar[k] = s.address().port; if (portlar.filter(Boolean).length === l.length) process.send(portlar); });
  });
}
