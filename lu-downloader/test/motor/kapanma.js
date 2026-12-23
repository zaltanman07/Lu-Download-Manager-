'use strict';
// Program, yaptığı her dosya işleminden hemen önce tek tek öldürülür ya da elektrik kesilir; yeniden açılınca her şey yerinde mi?
// Kayıp dosya, sahipsiz artık, "(2)" diye inen ikinci kopya, bozuk içerik kabul edilmez. Çalıştır: node test/motor/kapanma.js  (SEC=desen, ADIM=her kaçıncı işlem; ADIM=1 hepsi)
const { t, need, go, srv, fs, tmp, zipOf, kesinti, WIN } = require('./ortak'); const assert = require('assert'); const path = require('path'); const crypto = require('crypto'); const bencode = require('bencode');
const oz = (b) => crypto.createHash('sha256').update(b).digest('hex'), veri = (n, ad) => { const o = Buffer.alloc(n); let h = Buffer.from(ad); for (let i = 0; i < n; i += 32) { h = crypto.createHash('sha256').update(h).digest(); h.copy(o, i); } return o; };
const D = { '/tek.bin': veri(3e6, 'tek'), '/yavas.bin': veri(3e6, 'yavas'), '/film.mp4': veri(3e5, 'film'), '/yeni.pdf': veri(2.5e6, 'yeni'), '/arsiv.zip': zipOf(Array.from({ length: 12 }, (_, i) => [`klasor/dosya ${i}.txt`, 'içerik ' + i + ' '.repeat(3000)])) }; for (let i = 0; i < 40; i++) D[`/k/dosya-${i}.pdf`] = veri(40000 + i * 977, 'k' + i);
const saglam = new Set(Object.values(D).map(oz));
/** İçindekileri web kaynağından inen torrent. */
const TOR = [['1 büyük.bin', veri(1.4e6, 't1')], ['alt/2.bin', veri(2e5, 't2')], ['alt/üç.txt', veri(900, 't3')]]; for (const [ad, b] of TOR) D['/w/Dizi/' + ad] = b;
const torrent = (kaynak) => { const all = Buffer.concat(TOR.map(([, b]) => b)), p = []; for (let i = 0; i < all.length; i += 65536) p.push(crypto.createHash('sha1').update(all.subarray(i, i + 65536)).digest()); return bencode.encode({ info: { name: 'Dizi', 'piece length': 65536, pieces: Buffer.concat(p), files: TOR.map(([ad, b]) => ({ length: b.length, path: ad.split('/') })) }, 'url-list': kaynak }); };
/** Range bilen sunucu; /yavas.bin damla damla gelir, /e/…/tek.pdf ise /e/…/degis çağrılınca değişir. */
const degisen = new Set();
const yanit = (q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]), surum = 1; if (u === '/t.torrent') { r.end(torrent(`http://${q.headers.host}/w/`)); return true; } const e = /^\/e\/(\d+)\/(.*)/.exec(u); if (e) { if (e[2] === 'degis') { degisen.add(e[1]); r.end(); return true; } surum = degisen.has(e[1]) ? 2 : 1; u = surum > 1 ? '/yeni.pdf' : '/tek.bin'; }
  const b = D[u]; if (!b) { r.writeHead(404); r.end(); return true; }
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, z = m && m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1;
  r.writeHead(m ? 206 : 200, { 'Content-Length': z - a + 1, 'Accept-Ranges': 'bytes', ETag: `"${surum}"`, 'Content-Type': 'application/octet-stream', ...(m ? { 'Content-Range': `bytes ${a}-${z}/${b.length}` } : {}) });
  if (u !== '/yavas.bin') { r.end(b.subarray(a, z + 1)); return true; }
  let p = a; (function ver() { if (r.destroyed) return; if (p > z) return r.end(); r.write(b.subarray(p, Math.min(p + 40000, z + 1))); p += 40000; setTimeout(ver, 25); })(); return true;
};
/** Yeniden açılınca bulunan kusurlar. tam: hiç öldürülmediğinde çıkan sonuç; eski: orada da listede olmayan dosyalar (yeniden indirme eskisini silmez). */
function bak(x, tam, eski = []) {
  const kusur = [], sahipli = [], iki = (l) => l.filter((i) => / \(2\)/.test(i.name)).length; if (!x.items.length) return x.files.length ? ['listede yok ama dosyası duruyor: ' + x.files.map(([f]) => path.basename(f))] : []; // eklenmesi kayda geçmeden kapandı
  const icerik = (y, p) => y.files.filter(([f]) => f.startsWith(p + path.sep)).map(([f, h]) => f.slice(p.length) + h).sort().join();
  for (const [n, i] of x.items.entries()) {
    const o = tam.items[n] || {}, klasor = o.path && !tam.files.some(([p]) => p === o.path);
    sahipli.push(i.path, i.extracted, ...i.extras); const f = klasor ? [i.path, icerik(x, i.path)] : x.files.find(([p]) => p === i.path);
    if (i.status !== 'completed') kusur.push(`${i.name}: ${i.status} ${JSON.stringify(i.error)}`); else if (!f || !f[1]) kusur.push(i.name + ' kayıttaki yerinde yok'); else if (klasor ? f[1] !== icerik(tam, o.path) : !saglam.has(f[1])) kusur.push(i.name + ' bozuk');
    if (o.extracted && (!i.extracted || icerik(x, i.extracted) !== icerik(tam, o.extracted))) kusur.push(i.extracted ? 'arşivden çıkanlar bozuk' : 'arşiv açılmamış');
    for (const e of i.extras) { const s = x.files.find(([p]) => p === e); if (!s) kusur.push(path.basename(e) + ' kayıttaki yerinde yok'); else if (!tam.srt.has(s[1])) kusur.push(path.basename(e) + ' bozuk'); }
  }
  for (const [f] of x.files) { const ad = f.split(/[\\/]/).slice(-3).join('/'); if (!eski.includes(ad) && !sahipli.some((s) => s && (f === s || f.startsWith(s + path.sep)))) kusur.push('sahipsiz: ' + ad); }
  if (iki(x.items) > iki(tam.items)) kusur.push('ikinci kopya indi'); if (x.items.length !== tam.items.length) kusur.push(`listede ${x.items.length} indirme var, ${tam.items.length} olmalı`); if (x.items.some((i, n) => i.extras.length !== tam.items[n]?.extras.length)) kusur.push('altyazısı eksik');
  if (x.veri.some((f) => /\.yer$/.test(f))) kusur.push('yer defteri kalmış'); return kusur;
}
/**
 * kes: kesintinin türü; p program kapanıyor, e elektrik gidiyor. İki harfse ikincisi, açılıp toparlanırken gelir: orada hepsi denenemeyecek kadar çok
 * yer olduğundan her çalıştırmada rastgele yerler seçilir (ADIM verilirse o sıklıkta hepsi).
 */
const dene = (is, { seyrek = 1, kes = 'p', yavas, disk, eski } = {}) => async (c) => {
  const s = await srv(c, { route: yanit }), sik = Number(process.env.ADIM), cift = kes.length > 1, adim = (sik || (WIN ? 4 : 1)) * seyrek, kusurlar = [], rasgele = (n) => 1 + Math.floor(Math.random() * n);
  const bir = async (yer = [0]) => {
    const kok = tmp('lu-kap-'), oteki = disk && fs.mkdtempSync(path.join(disk, 'lu-kap-')), env = { ...(yavas ? { YAVASDISK: String(yavas) } : {}), ...(oteki ? { DISK: oteki } : {}) };
    try { const { ilk, ...x } = await kesinti(is, kok, s.url, yer, kes, env); return { say: ilk.say, yer: x.yer, x: x.sonuc }; } finally { for (const k of [kok, oteki]) if (k) fs.rmSync(k, { recursive: true, force: true, maxRetries: 5 }); }
  };
  const { say, x: tam } = await bir(); tam.srt = new Set(tam.items.flatMap((i) => i.extras.map((e) => tam.files.find(([p]) => p === e)[1]))); assert.ok(say > 10); assert.deepEqual(bak(tam, tam, eski), []);
  const isler = []; if (cift && !sik) for (let n = WIN ? 12 : 30; n--;) isler.push([rasgele(say), rasgele(14)]); else for (let n = 1; n <= say; n += adim) for (const k of cift ? [1, 2, 3, 5, 8, 12, 17] : [0]) isler.push([n, k]);
  const kez = isler.length; await Promise.all(Array.from({ length: WIN ? 3 : 4 }, async () => { while (isler.length) { const { x, yer } = await bir(isler.shift()), k = bak(x, tam, eski); if (k.length) kusurlar.push(`${yer}: ${[...new Set(k)].slice(0, 4).join(', ')}`); } }));
  assert.deepEqual(kusurlar, []); console.log(`         ${say} dosya işlemi, ${kez} deneme`);
};
const disk = WIN ? path.parse(process.cwd()).root : '/dev/shm', baska = (() => { try { return fs.statSync(disk).dev !== fs.statSync(require('os').tmpdir()).dev; } catch { return false; } })();
t('K1 tek dosya, program kapanıyor', dene('tek'), 240000);
t('K2 tek dosya, elektrik kesiliyor', dene('tek', { kes: 'e' }), 240000);
t('K3 kırk küçük dosya, program kapanıyor', dene('cok', { seyrek: 11 }), 240000);
t('K4 kırk küçük dosya, elektrik kesiliyor', dene('cok', { seyrek: 17, kes: 'e' }), 240000);
t('K5 kendiliğinden açılan arşiv, program kapanıyor', dene('arsiv', { seyrek: 2 }), 240000);
t('K6 kendiliğinden açılan arşiv, elektrik kesiliyor', dene('arsiv', { seyrek: 2, kes: 'e' }), 240000);
t('K7 altyazılı video iniyor, başka kategoriye geçiyor, adı değişiyor, program kapanıyor', dene('altyazi'), 240000);
t('K8 altyazılı video iniyor, başka kategoriye geçiyor, adı değişiyor, elektrik kesiliyor', dene('altyazi', { kes: 'e' }), 240000);
need(baska, 'ikinci disk yok')('K9 biten dosya başka diske taşınıyor, program kapanıyor', dene('disk', { seyrek: 2, disk }), 240000);
need(baska, 'ikinci disk yok')('K10 biten dosya başka diske taşınıyor, elektrik kesiliyor', dene('disk', { seyrek: 3, disk, kes: 'e' }), 240000);
t('K11 duraklatıp sürdürme, program kapanıyor', dene('durdur', { seyrek: 3 }), 240000);
t('K13 sunucuda değişen dosya eskisinin yerine iniyor, kategorisi de değişiyor, program kapanıyor', dene('esitle', { seyrek: 2 }), 240000);
t('K14 aynısı, elektrik kesiliyor', dene('esitle', { seyrek: 2, kes: 'e' }), 240000);
for (const [n, is, ad, o] of [[15, 'tek', 'tek dosya', { yavas: 1300 }], [16, 'cok', 'kırk küçük dosya', { seyrek: 17 }], [17, 'arsiv', 'kendiliğinden açılan arşiv', { seyrek: 2 }], [18, 'altyazi', 'altyazılı video, kategorisi ve adı değişiyor'], [19, 'yeniden', 'yeniden indirme', { seyrek: 2, eski: ['Lu Downloader/Diğer/tek.bin'] }], [20, 'esitle', 'eskisinin yerine inen', { seyrek: 2 }], [21, 'torrent', 'torrent', { seyrek: 2 }]])
  t(`K${n} yavaş diskte ${ad}, elektrik kesiliyor`, dene(is, { kes: 'e', yavas: 250, ...o }), 240000);
t('K22 torrent, program kapanıyor', dene('torrent', { seyrek: 2 }), 240000);
for (const [n, is, ad, o] of [[23, 'tek', 'tek dosya', {}], [24, 'altyazi', 'altyazılı video', {}], [25, 'esitle', 'eskisinin yerine inen', { seyrek: 2 }], [26, 'yeniden', 'yeniden indirme', { seyrek: 2, eski: ['Lu Downloader/Diğer/tek.bin'] }], [27, 'arsiv', 'arşiv', { seyrek: 2 }], [28, 'durdur', 'duraklatıp sürdürme', { seyrek: 3 }]])
  for (const [kes, ne] of [['pp', 'program kapanıyor, toparlanırken bir daha'], ['ee', 'elektrik kesiliyor, toparlanırken bir daha'], ['ep', 'elektrik kesiliyor, toparlanırken program kapanıyor'], ['pe', 'program kapanıyor, toparlanırken elektrik kesiliyor']])
    t(`K${n}${kes} ${ad}: ${ne}`, dene(is, { ...o, kes, yavas: /e/.test(kes) && 250 }), 400000);
t('K12 yeniden indirme, program kapanıyor', dene('yeniden', { seyrek: 2, eski: ['Lu Downloader/Diğer/tek.bin'] }), 240000);
go(2);
