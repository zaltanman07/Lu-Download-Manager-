'use strict';
// Gerçek Windows'ta USB bellek ve harici disk biçimleri (exFAT, FAT32): hız, dosya ve video inerken çekilip takılma, 4 GB sınırı. Yönetici yetkisi ister.
const { t, need, go, mgr, srv, until, sha, fs, tmp } = require('./ortak'); const path = require('path'), http = require('http'), crypto = require('crypto'); const { vhd, yonetici } = require('../vhd'), { hazirla, yayin, kareler, mgr: videolu } = require('./yayin'), { yap, es, bagla, yaz } = require('./esler'); const { sparse } = require('../../src/core/util');
const w = need(yonetici(), 'yönetici yetkisiyle açılmış Windows ister'), disk = (clean, tur, mb) => { const d = vhd(tur, mb); clean(() => d.birak()); return d; };
const bitti = (m, it, ms = 90000) => until(() => ['completed', 'error'].includes(it.status) && !m.tasks.has(it.id) && !m.settling.has(it.id), ms), kalan = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name);

w('D1 exFAT diskte 16 bağlantıyla 600 MB: sağlam, uzun duraklama yok', async (clean) => {
  const d = disk(clean, 'exfat', 3000), data = crypto.randomFillSync(Buffer.alloc(6e8 + 7)), s = await srv(clean, { data }), sure = {};
  for (const [ad, kok] of [['NTFS', tmp('lu-disk-')], ['exFAT', path.join(d.kok, 'inen')]]) {
    const m = mgr(clean, { connections: 16, baseDir: kok }), t0 = Date.now(), it = m.items.get(m.add({ url: s.url + '/buyuk.zip' })); let son = 0, at = t0, dur = 0;
    const g = setInterval(() => { const n = Date.now(); if (it.downloaded !== son || it.status !== 'downloading') { son = it.downloaded; at = n; } dur = Math.max(dur, n - at); }, 50); await until(() => ['completed', 'error'].includes(it.status), 90000); clearInterval(g);
    sure[ad] = `${((Date.now() - t0) / 1000).toFixed(1)} sn, en uzun duraklama ${(dur / 1000).toFixed(1)} sn`; if (it.status !== 'completed') throw new Error(ad + ': ' + JSON.stringify(it.error)); await bitti(m, it); if (sha(fs.readFileSync(it.path)) !== sha(data)) throw new Error(ad + ': dosya bozuk'); if (dur > 6000) throw new Error(`${ad}: ${dur} ms hiç veri yazılmadı`);
  }
  console.log('   ', JSON.stringify(sure), 'exFAT seyrek dosya tanıyor mu:', sparse.known(d.kok + 'x'));
}, 100000);
for (const tur of ['exfat', 'ntfs']) w(`D2 ${tur}: indirme sürerken disk çekiliyor, geri takılınca kesin bilinen yerden sürüyor`, async (clean) => {
  const d = disk(clean, tur, 1000), data = crypto.randomFillSync(Buffer.alloc(8e7)), s = await srv(clean, { data, left: 3e7 }), m = mgr(clean, { connections: 8, baseDir: path.join(d.kok, 'inen'), retries: 1 }), it = m.items.get(m.add({ url: s.url + '/yedek.zip' }));
  const insin = async (en) => { for (let n = -1; n !== it.downloaded || n < en; ) { n = it.downloaded; await new Promise((r) => setTimeout(r, 400)); } };
  await insin(1.5e7); await m.sync(Infinity); const kesin = it.downloaded; s.left = 2e7; await insin(kesin + 5e6); const once = it.downloaded; d.cek(); s.left = undefined; await until(() => it.status === 'error', 60000); const hata = it.error, kayit = it.downloaded;
  if (hata.code !== 'unplugged') throw new Error('hata: ' + JSON.stringify(hata)); if (kayit > kesin || kayit < 1e7) throw new Error(`kesin ${kesin}, çekilirken ${once}, kayıtta ${kayit}`);
  d.tak(); m.resume(it.id); await bitti(m, it); if (it.status !== 'completed') throw new Error('sürdürülemedi: ' + JSON.stringify(it.error)); if (sha(fs.readFileSync(it.path)) !== sha(data)) throw new Error('dosya bozuk'); const l = kalan(d.kok).filter((x) => /yedek|lupart/.test(x)); if (l.join() !== 'yedek.zip') throw new Error('kalan: ' + l);
  console.log(`    ${tur}: kesin ${kesin}, çekilirken ${once}, hata ${hata.message}`);
}, 60000);
w('D3 FAT32 diskte 5 GB: başlamadan söyleniyor; küçüğü iniyor; 4 GB\'lık dosya oraya taşınamayınca yerinde kalıyor', async (clean) => {
  const d = disk(clean, 'fat32', 7000), m = mgr(clean, { baseDir: path.join(d.kok, 'inen') }), boy = 5e9;
  const x = http.createServer((q, r) => { const [, a = 0] = /bytes=(\d+)/.exec(q.headers.range || '') || []; r.writeHead(206, { 'Content-Type': 'application/zip', ETag: '"b"', 'Content-Length': boy - a, 'Content-Range': `bytes ${a}-${boy - 1}/${boy}` }); r.write(Buffer.alloc(65536, 1)); }); await new Promise((r) => x.listen(0, '127.0.0.1', r)); clean(() => { x.closeAllConnections(); x.close(); });
  let t0 = Date.now(); const it = m.items.get(m.add({ url: `http://127.0.0.1:${x.address().port}/buyuk.zip` })); await bitti(m, it); if (it.error?.code !== 'fat') throw new Error('hata: ' + JSON.stringify([it.status, it.error])); const sure = Date.now() - t0; if (kalan(d.kok).some((f) => /^\.lu-|lupart|buyuk/.test(f))) throw new Error('kalan: ' + kalan(d.kok)); if (sure > 8000) throw new Error(sure + ' ms sürdü'); m.remove([it.id], true);
  const s = await srv(clean, {}), k = m.items.get(m.add({ url: s.url + '/kucuk.zip' })); await bitti(m, k); if (k.status !== 'completed' || sha(fs.readFileSync(k.path)) !== sha(s.data)) throw new Error('küçük dosya: ' + JSON.stringify([k.status, k.error]));
  const c = tmp('lu-disk-'), n = mgr(clean, { baseDir: c }), y = n.items.get(n.add({ url: s.url + '/film.zip' })); await bitti(n, y); fs.truncateSync(y.path, 4.3e9); n.setCategories(n.categories.map((g) => (g.id === 'other' ? { ...g, dir: path.join(d.kok, 'Diğer') } : g))); let e; await n.update(y.id, { category: 'other' }).catch((h) => { e = h; });
  if (!e || e.code !== 'fat') throw new Error('taşıma hatası: ' + (e && e.code) + ' ' + y.path); if (fs.statSync(y.path).size !== 4.3e9 || !y.path.startsWith(c)) throw new Error('dosya yerinde değil: ' + y.path); console.log(`    4 GB uyarısı ${sure} ms'de`);
}, 100000);
w('D4 video inerken disk çekiliyor, geri takılınca sürüyor, eksik kare yok', async (clean) => {
  const d = disk(clean, 'exfat', 1000), s = await yayin(clean, { delay: 150 }), m = videolu(clean, { connections: 8, baseDir: path.join(d.kok, 'inen') }), it = m.items.get(m.add({ url: s.url + '/cok.m3u8', media: {} }));
  await until(() => it.downloaded > 1e7, 90000); await m.sync(Infinity); const at = it.downloaded; await until(() => it.downloaded > at + 5e6, 60000); d.cek(); await until(() => it.status === 'error', 90000); const hata = it.error; if (hata.code !== 'unplugged') throw new Error('hata: ' + JSON.stringify(hata));
  d.tak(); s.delay = 0; s.hits.length = 0; m.resume(it.id); await bitti(m, it); if (it.status !== 'completed') throw new Error('sürdürülemedi: ' + JSON.stringify(it.error)); kareler(it.path, 1500); console.log(`    ${s.hits.filter((x) => /cok-/.test(x)).length}/500 parça yeniden indi, hata ${hata.message}`);
}, 100000);
w('D5 takılı olmayan diske eklenen indirme ve takılı olmayan diskteki yarım dosya nedenini söylüyor', async (clean) => {
  const d = disk(clean, 'ntfs', 500), s = await srv(clean, { left: 5e6 }), m = mgr(clean, { baseDir: path.join(d.kok, 'inen'), retries: 1 }), it = m.items.get(m.add({ url: s.url + '/yarim.zip' })); await until(() => it.downloaded > 3e6); m.pause(it.id); await until(() => !m.tasks.size); d.cek();
  s.left = undefined; m.resume(it.id); const b = m.items.get(m.add({ url: s.url + '/yeni.zip' })); await bitti(m, it); await bitti(m, b); const h = [it, b].map((i) => [i.status, i.error && i.error.code].join()); if (h.join(' ') !== 'error,unplugged error,unplugged') throw new Error(h.join(' ')); if (!(it.downloaded > 3e6)) throw new Error('ilerleme silinmiş: ' + it.downloaded);
  d.tak(); m.resume(it.id); m.resume(b.id); for (const i of [it, b]) { await bitti(m, i); if (i.status !== 'completed' || sha(fs.readFileSync(i.path)) !== sha(s.data)) throw new Error(i.name + ': ' + JSON.stringify([i.status, i.error])); }
}, 60000);
w('D6 torrent inerken disk çekiliyor, geri takılınca sürüyor, dosyalar sağlam', async (clean) => {
  const d = disk(clean, 'exfat', 1000), A = crypto.randomBytes(4e7), B = crypto.randomBytes(3e7), tor = yap('Dizi', [{ path: ['1.bin'], d: A }, { path: ['2.bin'], d: B }], 262144), s = await es(clean, tor, { uploadLimit: 1.2e7 }), m = mgr(clean, { baseDir: path.join(d.kok, 'inen') }), id = await m.addTorrentFile(yaz(tor, clean)), it = m.items.get(id);
  await bagla(m, tor.hash, s.addr); await until(() => it.downloaded > 1.5e7, 60000); await m.sync(Infinity); const at = it.downloaded; await until(() => it.downloaded > at + 5e6, 60000); d.cek(); await until(() => it.status === 'error', 60000); if (it.error.code !== 'unplugged') throw new Error('hata: ' + JSON.stringify(it.error));
  d.tak(); m.resume(id); await bagla(m, tor.hash, s.addr); await bitti(m, it); if (it.status !== 'completed') throw new Error('sürdürülemedi: ' + JSON.stringify(it.error)); for (const [n, b] of [['1.bin', A], ['2.bin', B]]) if (!fs.readFileSync(path.join(it.path, n)).equals(b)) throw new Error(n + ' bozuk'); if (path.basename(it.path) !== 'Dizi') throw new Error(it.path);
}, 90000);
(yonetici() ? hazirla({ uzun: true }) : Promise.resolve()).then(() => go(1));
