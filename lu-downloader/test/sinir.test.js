'use strict';
// Hız sınırı bütün indirmelerin toplamıdır (manager.js, deal): paylar doğru bölünüyor mu? Gerçek hızla sınaması motor/video.js V29 ve motor/torrent.js T9'da.
const test = require('node:test'); const assert = require('node:assert');
const { manager } = require('./helpers'); const { MediaTask } = require('../src/core/media'); const { Limiter } = require('../src/core/util');

test('hız sınırının payları: toplam sınırı aşmıyor, artan dağılıyor, kendi sınırı ve canlı yayının harcadığı sayılıyor', async () => {
  const m = manager({}), torrent = { throttleDownload(r) { this.r = r; }, throttleUpload(r) { this.u = r; } }; m.torrentClient = torrent;
  const koy = (id, kind, o = {}) => { m.items.set(id, { id, kind, status: 'downloading', media: {}, limitKB: 0, ...o }); m.tasks.set(id, kind === 'media' ? Object.assign(Object.create(MediaTask.prototype), { limit(r) { this.rate = r; } }) : {}); };
  const hiz = (o) => { for (const [id, kb] of Object.entries(o)) m.rates.set(id, kb * 1024); }, kb = (r) => (r > 0 ? Math.round(r / 1024) : 0), yakin = (web, video, tor, ne) => { m.deal(); const v = [kb(m.global.rate), kb((m.tasks.get('v') || {}).rate), kb(torrent.r)]; [web, video, tor].forEach((x, i) => assert.ok(Math.abs(v[i] - x) <= x * 0.05 + 1, `${ne}: ${v} (beklenen ${[web, video, tor]})`)); };
  koy('w', 'http'); koy('v', 'media'); koy('t', 'torrent'); m.cap = 900 * 1024; yakin(300, 300, 300, 'üçü de istekli'); assert.equal(kb(torrent.u), 75);
  hiz({ w: 50, v: 300, t: 300 }); yakin(65, 417, 417, 'yavaş olanın artanı'); hiz({ w: 60, v: 417, t: 417 }); yakin(300, 300, 300, 'yavaş olan hızlanınca');
  hiz({ w: 0, v: 300, t: 300 }); yakin(45, 427, 427, 'duran indirme'); hiz({ w: 45, v: 427, t: 427 }); koy('w2', 'ftp'); hiz({ w2: 45 }); yakin(450, 225, 225, 'iki normal indirme iki pay alır');
  m.items.get('v').limitKB = 100; hiz({ w: 225, w2: 225, v: 100, t: 225 }); yakin(533, 100, 267, 'kendi sınırı olan video'); m.items.get('t').limitKB = 50; hiz({ w: 300, w2: 233, t: 50 }); yakin(750, 100, 50, 'kendi sınırı olan torrent');
  m.items.get('v').limitKB = m.items.get('t').limitKB = 0; koy('c', 'media', { onair: true }); hiz({ w: 375, w2: 375, v: 100, t: 50, c: 500 }); yakin(200, 100, 100, 'canlı yayın kaydı'); assert.equal(m.tasks.get('c').rate, undefined);
  hiz({ c: 5000 }); yakin(23, 11, 11, 'sınırı tek başına aşan kayıt ötekileri durdurmaz'); m.cap = 0; m.items.get('v').limitKB = 100; yakin(0, 100, 0, 'sınır kapalı'); assert.equal(torrent.r, -1);
  m.tasks.clear(); m.items.clear(); m.torrentClient = null; await m.close();
});
test('video seçeneği verilmeden eklenen video (toplu ekleme) hız paylaşımını düşürmüyor', async () => {
  const m = manager({ limitOn: true, limitKB: 500 }); m.pump = () => {}; const it = m.items.get(m.add({ url: 'http://127.0.0.1:9/film.mp4', kind: 'media' })); assert.equal(it.media, null);
  const t = Object.assign(Object.create(MediaTask.prototype), { limit(r) { this.rate = r; } }); m.tasks.set(it.id, t); m.deal(); assert.equal(t.rate, 500 * 1024); m.tasks.clear(); await m.close();
});
test('sınır sık sık değişirken toplam tutuyor ve bekleyenler salınmıyor', async () => {
  const l = new Limiter(1e6), t0 = performance.now(), son = t0 + 2000; let n = 0, izin = 0, once = t0;
  const oran = setInterval(() => { const s = performance.now(); izin += (l.rate * (s - once)) / 1000; once = s; l.setRate(l.rate === 1e6 ? 6e5 : 1e6); }, 50);
  await Promise.all(Array.from({ length: 16 }, async () => { while (performance.now() < son) { await l.take(65536); n += 65536; } })); clearInterval(oran); izin += (l.rate * (performance.now() - once)) / 1000;
  assert.ok(n < izin * 1.1 + 2e5 && n > izin * 0.8, `${n} bayt geçti, izin ${Math.round(izin)}`);
});
