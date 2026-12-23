'use strict';
// Aynı anda yapılan işler: yavaş diskte silme, taşıma ya da ad değiştirme sürerken gelen ikinci istek.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const { DATA, sha, server, manager, until, settle } = require('./helpers');
const oku = (f) => sha(fs.readFileSync(f)), bekle = (ms) => new Promise((r) => setTimeout(r, ms));
async function ile(cfg, ayar, run) { const s = await server(cfg), m = manager(ayar); try { await run(s, m); } finally { await m.close(); s.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); } }
/** Bir dosya işlemini geciktirir. */
function yavas(ad, uyar, ms) { const eski = fs.promises[ad]; let n = 0; fs.promises[ad] = async (...a) => { if (uyar(...a)) { n++; await bekle(ms); } return eski(...a); }; return { get sayi() { return n; }, geri: () => { fs.promises[ad] = eski; } }; }

test('yeniden indir: yarım dosya silinirken sürdürülürse dosya kısa kalmıyor', () => ile({ delay: 6 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 2e6); m.pause(id); await until(() => !m.tasks.size);
  const rm = yavas('rm', (f) => /lupart$/.test(f), 300);
  try { const p = m.redownload(id); await until(() => rm.sayi); m.resume(id); await bekle(100); await p; } finally { rm.geri(); }
  await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(it.size, DATA.length); assert.equal(oku(it.path), sha(DATA)); assert.deepEqual(fs.readdirSync(it.dir), ['a.zip']);
}));

/** Biten dosya başka diske kopyalanırken işi yapar. Klasörler arası taşımaya "başka disk" yanıtı verilir. */
const tasinirken = (is) => ile({ delay: 4 }, { connections: 4 }, async (s, m) => {
  const cp = yavas('cp', () => true, 400), { rename } = fs.promises; fs.promises.rename = (a, b) => (/lupart$/.test(a) && path.dirname(a) !== path.dirname(b) ? Promise.reject(Object.assign(new Error('EXDEV'), { code: 'EXDEV' })) : rename(a, b));
  try { const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 1e6); m.update(id, { category: 'programs' }); s.delay = 0; await until(() => it.phase === 'moving' && cp.sayi); await is(m, it, s); } finally { cp.geri(); fs.promises.rename = rename; }
});
test('başka diske taşınırken seçilen kategori ve verilen ad geçerli oluyor', () => tasinirken(async (m, it) => {
  const ad = m.rename(it.id, 'yeni ad.zip'); m.update(it.id, { category: 'images' }); await settle(m, it.id); await ad; await until(() => !it.phase);
  assert.equal(path.relative(m.settings.baseDir, it.path), path.join('Görseller', 'yeni ad.zip')); assert.deepEqual([it.category, it.name], ['images', 'yeni ad.zip']); assert.equal(oku(it.path), sha(DATA));
}));

test('bitmekte olan indirmenin aldığı ad başka dosyaya verilmiyor, üstüne yazılmıyor', () => tasinirken(async (m, it) => {
  const f = path.join(it.dir, 'eski.zip'); fs.writeFileSync(f, 'kullanıcının dosyası'); const o = { ...it, id: 'x', status: 'completed', path: f, partPath: null, name: 'eski.zip', phase: null }; m.items.set('x', o);
  await assert.rejects(m.rename('x', 'a.zip'), (e) => e.code === 'exists'); await settle(m, it.id); assert.equal(oku(it.path), sha(DATA)); assert.equal(fs.readFileSync(f, 'utf8'), 'kullanıcının dosyası'); assert.notEqual(o.path, it.path);
}));

test('duraklatmanın hemen ardından gelen yeniden indir yutulmuyor', () => ile({ delay: 6 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 2e6); m.pause(id); assert.ok(m.tasks.has(id)); await m.redownload(id);
  await until(() => it.status !== 'paused', 2000); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it.path), sha(DATA)); assert.deepEqual(fs.readdirSync(it.dir), ['a.zip']);
}));

test('biten dosya diske işlenirken yeniden indiriliyor ve o işlem hata veriyor: arkada takılan iş kalmıyor', () => ile({ data: DATA.subarray(0, 300000) }, {}, async (s, m) => {
  const asil = m.settle.bind(m); let boz; m.settle = () => new Promise((_ok, no) => { boz = () => no(Object.assign(new Error('EBUSY'), { code: 'EBUSY', syscall: 'open' })); }); // antivirüs dosyayı tutuyor
  const id = m.add({ url: s.url + '/a.zip' }); await settle(m, id); assert.equal(m.settling.size, 1); const eski = boz; m.settle = asil;
  await m.redownload(id); eski(); const it = await settle(m, id); await until(() => !m.settling.size, 3000); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it.path), sha(s.data));
}));

test('kapanırken beklenen işlerden biri hata verse de son kayıt yazılıyor', () => ile({ data: DATA.subarray(0, 300000) }, {}, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = await settle(m, id); await until(() => !m.settling.size); m.save();
  const bozuk = Promise.reject(new Error('beklenmeyen')); bozuk.catch(() => {}); m.settling.set('x', bozuk); it.name = 'son hali.zip'; await m.close();
  assert.equal(JSON.parse(fs.readFileSync(m.file)).items[0].name, 'son hali.zip');
}));
