'use strict';
// Yer defteri (state.json.yer): uygulama, dosyayı yerine koyduktan sonra kayda geçiremeden kapanırsa açılışta ne oluyor? Her dosya işleminde öldüren geniş deneme: test/motor/kapanma.js
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path');
const { manager, server, settle } = require('./helpers'); const bekle = async (f) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error('zaman aşımı: ' + f); };
/** Kaydı elle kurulmuş bir uygulama klasörü. kur(kök, öğe) öğeyi ve dosyaları hazırlar, defterin satırlarını döndürür. */
async function kur(ekle, hazirla, elektrik) {
  const m = manager({}); const id = m.add({ paused: true, ...ekle }); m.pause(id); await m.close(); const st = JSON.parse(fs.readFileSync(m.file, 'utf8')), it = st.items.find((i) => i.id === id), koy = (p, x) => { const f = path.join(it.dir, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, x); return f; }, bilgi = (f) => { const { size, mtimeMs } = fs.statSync(f); return { size, mtime: mtimeMs }; };
  const satir = hazirla(it, koy, bilgi); if (elektrik) st.boot -= 5000; fs.writeFileSync(m.file, JSON.stringify(st)); fs.writeFileSync(m.file + '.yer', satir.map((o, i) => JSON.stringify([id, o, st.notes[0] + 1 + i]) + '\n').join('') + '["yarım');
  const x = manager({}, m.root); return { x, it: x.items.get(id), dir: it.dir, bit: async () => { await x.close(); assert.ok(!fs.existsSync(m.file + '.yer'), 'defter kalmış'); fs.rmSync(m.root, { recursive: true, force: true }); } };
}
const video = (it, koy, bilgi) => { it.status = 'queued'; it.partPath = path.join(it.dir, 'abcd1234.lupart'); koy('abcd1234.lupart/v.part', 'artık'); const a = koy('abcd1234.lupart/out.tr.srt', 'altyazı'), to = koy('Film.mp4', 'görüntü'); return [{ from: path.join(it.partPath, 'out.mp4'), to, ...bilgi(to), set: { category: 'video' }, rest: [[a, path.join(it.dir, 'Film.srt')]] }]; };
test('video yerine konmuş, altyazısı konurken uygulama kapanmış: ikisi de öğeye geçiyor, çalışma klasörü siliniyor', async () => {
  const k = await kur({ url: 'https://v.w/video', kind: 'media', media: { quality: '720' } }, video); assert.deepEqual([k.it.status, k.it.name, k.it.path, k.it.extras, k.it.size], ['completed', 'Film.mp4', path.join(k.dir, 'Film.mp4'), [path.join(k.dir, 'Film.srt')], Buffer.byteLength('görüntü')]);
  await bekle(() => fs.readdirSync(k.dir).sort().join() === 'Film.mp4,Film.srt'); await k.bit();
});
test('video ve altyazısı yerine konmuş, elektrik kesilmiş: dosyalara güvenilmiyor, yeniden inen onların yerini alıyor', async () => {
  const k = await kur({ url: 'https://v.w/video', kind: 'media', media: { quality: '720' } }, (it, ...a) => { const l = video(it, ...a); fs.renameSync(...l[0].rest[0]); return l; }, true); assert.ok(!fs.existsSync(path.join(k.dir, 'Film.srt'))); assert.notEqual(k.it.status, 'completed'); assert.deepEqual([k.it.replacePath, k.it.path, k.it.partPath], [path.join(k.dir, 'Film.mp4'), null, path.join(k.dir, 'abcd1234.lupart')]); await k.bit();
});
test('biten klasör (torrent) taşınmış, art arda iki kez: yeni yeri biliniyor', async () => {
  const k = await kur({ url: 'magnet:?xt=urn:btih:' + 'a'.repeat(40) }, (it, koy, bilgi) => { koy('Son ad/içinde.txt', 'x'); const son = path.join(it.dir, 'Son ad'), b = bilgi(son); it.status = 'completed'; it.path = path.join(it.dir, 'eski'); return [{ from: it.path, to: path.join(it.dir, 'ara'), ...b, set: { category: 'documents' } }, { from: path.join(it.dir, 'ara'), to: son, ...b, set: { nameFixed: true } }]; });
  assert.deepEqual([k.it.status, k.it.name, k.it.path, k.it.category], ['completed', 'Son ad', path.join(k.dir, 'Son ad'), 'documents']); await k.bit();
});
test('taşınmamış ya da yerinde eski bir adaşı duran dosya bitmiş sayılmıyor', async () => {
  const eski = (it, koy, bilgi) => { it.partPath = koy('a.bin.lupart', '12345'); const to = koy('a.bin', '54321'), b = bilgi(it.partPath); fs.utimesSync(to, 1e9, 1e9); return [{ from: it.partPath, to, ...b }]; };
  for (const parcali of [true, false]) { const k = await kur({ url: 'http://127.0.0.1:9/a.bin' }, (it, ...a) => { const l = eski(it, ...a); if (!parcali) fs.rmSync(it.partPath); return l; }); assert.notEqual(k.it.status, 'completed'); assert.equal(fs.readFileSync(path.join(k.dir, 'a.bin'), 'utf8'), '54321'); await k.bit(); }
});
test('eklenmesi kayda geçmemiş indirmenin yarım dosyası siliniyor, başka hiçbir dosyaya dokunulmuyor', async () => {
  const m = manager({}); m.add({ url: 'http://127.0.0.1:9/a.bin', paused: true }); await m.close(); const d = path.join(m.root, 'x'); fs.mkdirSync(d); const f = (n) => { fs.writeFileSync(path.join(d, n), n); return path.join(d, n); }, yarim = f('b.bin.lupart'), kopya = f('c.bin.lupart'); f('belge.txt'); f('d.lupart.txt');
  fs.writeFileSync(m.file + '.yer', [['yok', { partPath: yarim }], ['yok', { tmp: kopya }], ['yok', { partPath: path.join(d, 'belge.txt') }], ['yok', { tmp: d }], ['yok', { texts: [path.join(d, 'belge.txt')] }], ['yok', { partPath: 'd.lupart' }], ['yok', { from: path.join(d, 'z'), to: path.join(d, 'belge.txt'), size: 9 }]].map((x, i) => JSON.stringify([...x, 100 + i])).join('\n'));
  const x = manager({}, m.root); await bekle(() => fs.readdirSync(d).length === 2); assert.deepEqual(fs.readdirSync(d).sort(), ['belge.txt', 'd.lupart.txt']); await x.close(); fs.rmSync(m.root, { recursive: true, force: true });
});
test('bozulmuş defterle de açılıyor, dosyalara zarar gelmiyor', async () => {
  let n = 11; const rnd = () => (n = (n * 1103515245 + 12345) % 2147483648) / 2147483648, sec = (a) => a[Math.floor(rnd() * a.length)], m = manager({}), ids = [1, 2, 3].map((i) => m.add({ url: `http://127.0.0.1:9/${i}.bin`, paused: true })); await m.close();
  const st = JSON.parse(fs.readFileSync(m.file, 'utf8')), dir = st.items[0].dir, yol = (a) => path.join(dir, a), adlar = ['1.bin', '2.bin', '3.bin', 'önemli.txt']; fs.mkdirSync(dir, { recursive: true }); for (const a of adlar) fs.writeFileSync(yol(a), 'aynı boy ' + a.length); Object.assign(st.items[0], { status: 'completed', path: yol('1.bin'), extras: [yol('1.srt')] }); const ham = JSON.stringify(st);
  const deger = () => sec([null, 0, '', 'x', [], {}, true, 1e300, '../../etc', '\u0000', ...adlar.map(yol), yol('9.bin.lupart'), yol('yok'), [yol('önemli.txt')], [[yol('önemli.txt'), yol('9.srt')]], dir, fs.statSync(yol('1.bin')).size]);
  for (let i = 0; i < 400; i++) {
    const satir = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => { const o = {}; for (const k of ['partPath', 'tmp', 'unpackTo', 'torrent', 'own', 'texts', 'from', 'to', 'size', 'mtime', 'set', 'rest']) if (rnd() < 0.45) o[k] = deger(); let s = JSON.stringify([rnd() < 0.8 ? sec(ids) : deger(), rnd() < 0.95 ? o : deger(), rnd() < 0.9 ? 100 : deger()]); if (rnd() < 0.15) s = s.slice(0, Math.floor(rnd() * s.length)); return s; }).join('\n');
    fs.writeFileSync(m.file, ham); fs.writeFileSync(m.file + '.yer', satir); let x;
    try { x = manager({}, m.root); assert.equal(x.items.size, 3); x.pauseAll(); x.save(); await x.close(); for (const a of adlar) assert.ok(fs.existsSync(yol(a)), a + ' gitmiş'); assert.ok(!fs.existsSync(m.file + '.yer')); } catch (e) { e.message += '\ndefter: ' + satir; throw e; }
  }
  fs.rmSync(m.root, { recursive: true, force: true });
});

test('kayda geçmiş işlerin defterde kalmış eski satırları yok sayılıyor, bitmemişler ve yeniler işleniyor', async () => {
  const m = manager({}), ids = [1, 2, 3].map((i) => m.add({ url: `http://127.0.0.1:9/${i}.bin`, paused: true })); await m.close(); const st = JSON.parse(fs.readFileSync(m.file, 'utf8')), dir = st.items[0].dir; fs.mkdirSync(dir, { recursive: true }); st.notes = [7, 5];
  const satir = [6, 5, 8].map((no, i) => { const from = path.join(dir, `${i}.bin.lupart`), to = path.join(dir, `${i}.bin`); fs.writeFileSync(to, 'veri'); st.items[i].partPath = from; return JSON.stringify([ids[i], { from, to, size: 4, mtime: 0, set: {}, rest: [] }, no]); }); // 6: kayıttan önce bitmişti, 5: sürüyordu, 8: kayıttan sonra
  fs.writeFileSync(m.file, JSON.stringify(st)); fs.writeFileSync(m.file + '.yer', satir.join('\n')); const x = manager({}, m.root); assert.deepEqual(ids.map((i) => x.items.get(i).status), ['paused', 'completed', 'completed']); await x.close(); assert.ok(JSON.parse(fs.readFileSync(m.file, 'utf8')).notes[0] >= 8); fs.rmSync(m.root, { recursive: true, force: true });
});
/** "Tamamlandı" diye kayda geçmiş ama diske işlenmesi bitmemiş dosya: baştaki güven kadarı sağlam, gerisi sıfır. */
async function kesin(guven, elektrik, ek = {}) {
  const BOY = 3e6, data = Buffer.alloc(BOY, 'güvenli değil '), s = await server({ data }), m = manager({ connections: 4, autoConnections: false }), it = await settle(m, m.add({ url: s.url + '/film.bin', headers: { Cookie: 'a=1' } })); assert.equal(it.status, 'completed'); await bekle(() => !m.unsure.size); assert.equal(it.headers.Cookie, undefined); await m.close();
  const st = JSON.parse(fs.readFileSync(m.file, 'utf8')), i = st.items[0]; assert.equal(i.unsure, undefined); assert.equal(i.secret, undefined); const h = fs.openSync(i.path, 'r+'); fs.writeSync(h, Buffer.alloc(BOY - guven), 0, BOY - guven, guven); fs.closeSync(h);
  i.unsure = { from: i.path + '.lupart', segments: guven ? [{ s: 0, p: guven, e: BOY - 1 }] : [], downloaded: guven, over: false, ...ek }; if (elektrik) st.boot -= 5000; fs.writeFileSync(m.file, JSON.stringify(st)); s.ranges.length = 0; const say = st.stats.count;
  const x = manager({}, m.root), y = x.items.get(i.id); return { s, x, y, data, say, dir: i.dir, once: i.path, bit: async () => { await x.close(); s.close(); fs.rmSync(m.root, { recursive: true, force: true }); } };
}
test('diske işlenmeden elektriği kesilen dosyaya güvenilmiyor: güvenli yerinden sürüp tamamlanıyor', async () => {
  for (const guven of [2e6, 0]) { const k = await kesin(guven, true); assert.notEqual(k.y.status, 'completed'); await settle(k.x, k.y.id); assert.equal(k.y.status, 'completed', JSON.stringify(k.y.error)); assert.equal(k.y.path, k.once); assert.ok(fs.readFileSync(k.y.path).equals(k.data)); assert.deepEqual(fs.readdirSync(k.dir), ['film.bin']); assert.equal(k.x.stats.count, k.say); assert.ok(k.s.ranges.length && k.s.ranges.every((r) => Number(/\d+/.exec(r)[0]) >= guven), 'sağlam bölüm yeniden istenmiş: ' + k.s.ranges); await k.bit(); }
});
test('yalnızca uygulama kapandıysa dosyaya güveniliyor, işaret diske işlenince kalkıyor', async () => {
  const k = await kesin(3e6, false); assert.equal(k.y.status, 'completed'); await bekle(() => !k.x.unsure.size); k.x.save(); assert.equal(JSON.parse(fs.readFileSync(k.x.file, 'utf8')).items[0].unsure, undefined); assert.equal(k.y.path, k.once); await k.bit();
});
test('yarım adına dönemeyen ya da eskisinin yerine inmiş dosya yeniden inince yine aynı yere konuyor', async () => {
  for (const ek of [{ from: '/yok/böyle/yer.lupart' }, { from: null }, { over: true }, { segments: [{ s: 0, p: 9e9, e: 5 }, null] }]) { const k = await kesin(1e6, true, ek); await settle(k.x, k.y.id); assert.equal(k.y.status, 'completed', JSON.stringify(k.y.error)); assert.equal(k.y.path, k.once); assert.ok(fs.readFileSync(k.y.path).equals(k.data)); assert.deepEqual(fs.readdirSync(k.dir), ['film.bin']); await k.bit(); }
});
