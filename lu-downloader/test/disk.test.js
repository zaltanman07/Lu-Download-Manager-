'use strict';
// USB bellek, harici disk, ağ sürücüsü: indirme sürerken çekilip yeniden takılınca dosya bozulmamalı, kesin bilinen yerden sürmeli.
// Çekilme burada klasörün yok olmasıyla canlandırılır; Windows açık dosyası olan klasörü oynatmadığı için orada gerçek sanal diskle denenir (test/motor/disk.js).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const { server, manager, until, cekilirDisk, DATA } = require('./helpers');
const cek = process.platform === 'win32' ? test.skip : test, bitti = (m, it) => until(() => ['completed', 'error'].includes(it.status) && !m.tasks.has(it.id) && !m.settling.has(it.id));
/** Sunucunun verdiği kadarı inene dek bekler. */
const insin = async (it, en) => { for (let n = -1; n !== it.downloaded || n < en; ) { n = it.downloaded; await new Promise((r) => setTimeout(r, 300)); } };
/** Diski ve sunucusuyla bir deneme: run(disk, sunucu, yönetici, indirme) */
async function ile(cfg, run, hazirla = () => {}) {
  const d = await cekilirDisk(); hazirla(d); const s = await server(cfg), m = manager({ connections: 4, baseDir: d.kok, retries: 1 });
  try { const it = m.items.get(m.add({ url: s.url + '/yedek.zip' })); await run(d, s, m, it); } finally { await m.close(); s.close(); d.birak(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }
}
const saglam = (it, d) => {
  assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.ok(fs.readFileSync(it.path).equals(DATA), 'dosya bozuk'); assert.equal(path.basename(it.path), 'yedek.zip');
  assert.deepEqual(fs.readdirSync(d.kok, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name), ['yedek.zip'], 'sahipsiz dosya kaldı');
};

cek('indirme sürerken disk çekilip takılıyor: diske indiği kesin olan yerden sürüyor, dosya sağlam', () => ile({ left: 5e6 }, async (d, s, m, it) => {
  await insin(it, 3e6); await m.sync(Infinity); const kesin = it.downloaded; s.left = 3e6; await insin(it, kesin + 1e6); d.cek(); s.left = undefined; await bitti(m, it);
  assert.deepEqual([it.status, it.error.code, it.downloaded], ['error', 'unplugged', kesin]); d.tak(); m.resume(it.id); await bitti(m, it); saglam(it, d);
}));
cek('daha hiç diske işlenmemişken çekiliyor: baştan iniyor, dosya sağlam', () => ile({ left: 5e6 }, async (d, s, m, it) => {
  await insin(it, 3e6); d.cek(); s.left = undefined; await bitti(m, it); assert.deepEqual([it.status, it.error.code, it.downloaded], ['error', 'unplugged', 0]); d.tak(); m.resume(it.id); await bitti(m, it); saglam(it, d);
}));
cek('disk kısa süre yazdıklarını kaybedip hemen geri geliyor (gevşek kablo): kaybolan kısım yeniden iniyor', () => ile({ left: 5e6 }, async (d, s, m, it) => {
  await insin(it, 3e6); await m.sync(Infinity); const kesin = it.downloaded; s.left = 3e6; await insin(it, kesin + 1e6); d.araya.sync = () => { delete d.araya.sync; throw Object.assign(new Error('EIO'), { code: 'EIO', syscall: 'fdatasync' }); };
  await m.sync(Infinity); s.left = undefined; await bitti(m, it); assert.deepEqual([it.status, it.error.code, it.downloaded], ['error', 'unplugged', kesin]); d.cek(); d.tak(); m.resume(it.id); await bitti(m, it); saglam(it, d);
}));
cek('dosya adını alırken çekiliyor', () => ile({}, async (d, s, m, it) => { d.araya.rename = () => { delete d.araya.rename; d.cek(); }; await bitti(m, it); assert.deepEqual([it.status, it.error.code], ['error', 'unplugged']); d.tak(); m.resume(it.id); await bitti(m, it); saglam(it, d); }));
cek('bittikten hemen sonra, diske işlenirken çekiliyor: "tamamlandı" kalmıyor, sürdürülünce aynı yere iniyor', () => ile({}, async (d, s, m, it) => {
  let n = 0; d.araya.sync = () => new Promise((r) => setTimeout(r, n++ ? 0 : 400)); await until(() => it.status === 'completed'); const say = m.stats.count; d.cek(); await bitti(m, it);
  assert.deepEqual([it.status, it.error.code, m.stats.count], ['error', 'unplugged', say - 1]); d.tak(); m.resume(it.id); await bitti(m, it); saglam(it, d); assert.equal(m.stats.count, say);
}));
cek('disk takılı değilken eklenen indirme nedenini söylüyor, takılıp sürdürülünce iniyor', () => ile({}, async (d, s, m) => {
  d.cek(); const it = m.items.get(m.add({ url: s.url + '/sonra.zip' })); await bitti(m, it); assert.deepEqual([it.status, it.error.code], ['error', 'unplugged']); d.tak(); m.resume(it.id); await bitti(m, it); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.ok(fs.readFileSync(it.path).equals(DATA));
}));
test('klasörü silinen indirme "disk takılı değil" demiyor; 4 GB\'tan az yeri olan sağlam diske "FAT32" denmiyor', async () => {
  const { unplugged, holdsBig } = require('../src/core/util'), k = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lu-yer-')), { open, statfs } = fs.promises; let n = 0;
  try {
    assert.equal(await unplugged(path.join(k, 'yok', 'alt', 'a.zip')), false); if (process.platform === 'win32') assert.equal(await unplugged('Q:\\yok\\a.zip'), true);
    fs.promises.open = (...a) => { n++; return open.apply(fs.promises, a); }; fs.promises.statfs = async () => ({ bavail: 1e6, bsize: 4096 }); assert.equal(await holdsBig(k), true); assert.equal(n, 0); // bakılmadı bile
    fs.promises.statfs = async () => null; assert.equal(await holdsBig(k), true); assert.deepEqual(fs.readdirSync(k), []);
  } finally { Object.assign(fs.promises, { open, statfs }); fs.rmSync(k, { recursive: true }); }
});
test('FAT32 disk: 4 GB\'a sığmayan dosyaya başlanmıyor, nedeni söyleniyor, artık kalmıyor', () => ile({ route: (q, r) => { const [, a = 0] = /bytes=(\d+)/.exec(q.headers.range || '') || []; r.writeHead(206, { 'Content-Type': 'application/zip', ETag: '"b"', 'Content-Length': 5e9 - a, 'Content-Range': `bytes ${a}-${5e9 - 1}/${5e9}` }); r.write(Buffer.alloc(65536, 1)); return true; } }, async (d, s, m, it) => {
  await bitti(m, it); assert.deepEqual([it.status, it.error.code], ['error', 'fat']); assert.deepEqual(fs.readdirSync(d.kok, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()), []);
}, (d) => { d.araya.truncate = (n, asil) => { if (n > 2 ** 32 - 1) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'ftruncate' }); return asil(); }; }));
test('diske işleme emrini tanımayan sürücüde indirme aksamıyor', () => ile({ left: 5e6 }, async (d, s, m, it) => {
  d.araya.sync = () => { throw Object.assign(new Error('EISDIR'), { code: 'EISDIR', syscall: 'fdatasync' }); }; await insin(it, 3e6); await m.sync(Infinity); const vardi = it.downloaded; m.pause(it.id); await until(() => !m.tasks.size); assert.equal(it.downloaded, vardi);
  s.left = undefined; m.resume(it.id); await bitti(m, it); saglam(it, d);
}));
