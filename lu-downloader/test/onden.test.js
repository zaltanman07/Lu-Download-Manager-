'use strict';
// Önden indirme: ekleme penceresi açıkken dosya arkada iner; onaylanınca kaldığı yerden listeye girer, vazgeçilince iz bırakmaz.
const test = require('node:test'), assert = require('node:assert/strict'); const fs = require('fs'); const path = require('path');
const { server, manager, until, settle, sha, DATA } = require('./helpers');
const dosyalar = (m) => (fs.existsSync(m.settings.baseDir) ? fs.readdirSync(m.settings.baseDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(m.settings.baseDir, path.join(f.parentPath, f.name)).split(path.sep).join('/')).sort() : []);
const yavas = (o = {}) => server({ delay: 15, ...o });

const klasorler = (m) => (fs.existsSync(m.settings.baseDir) ? fs.readdirSync(m.settings.baseDir, { recursive: true, withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name) : null);

test('onaylanınca kaldığı yerden sürüyor, pencerede seçilenler uygulanıyor', async () => {
  const s = await yavas(), m = manager({ connections: 8 }), done = [], gone = []; m.on('done', (i) => done.push(i.name)); m.on('idle', () => gone.push('idle'));
  try {
    const url = s.url + '/get', id = await m.startEarly({ url, headers: { Referer: 'https://a.test/' } }), e = m.early.it; await until(() => e.downloaded > 1e6);
    assert.deepEqual([m.items.size, m.tasks.size, m.stats.total, m.index().urls.size], [0, 0, 0, 0], 'onaydan önce listede olmamalı'); assert.equal(dosyalar(m).length, 1);
    const at = e.downloaded, got = m.add({ url, early: id, headers: { Referer: 'https://a.test/' }, name: 'Rapor.pdf', keepName: true, category: 'documents', checksum: sha(DATA), limitKB: 0 }); assert.equal(got, id); assert.ok(m.items.get(id).downloaded >= at && m.stats.total >= at); assert.equal(m.early, null);
    s.delay = 0; const it = await settle(m, id); assert.deepEqual([it.status, it.checksumOk, it.nameFixed, dosyalar(m)], ['completed', true, true, ['Belgeler/Rapor.pdf']], JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA)); await until(() => m.stats.total >= DATA.length); assert.ok(m.stats.total < DATA.length * 1.2, 'baytlar bir kez sayılmalı: ' + m.stats.total); await until(() => gone.length); assert.deepEqual([done, m.stats.count], [['Rapor.pdf'], 1]);
  } finally { await m.close(); s.close(); }
});

test('onaydan önce bitmişse onaylanınca hemen tamamlanıyor; "sonra indir" ve dolu kuyruk da', async () => {
  const s = await yavas({ delay: 0 }), m = manager({ maxConcurrent: 1 });
  try {
    for (const [n, o] of [['a', {}], ['b', { paused: true }], ['c', { dir: path.join(m.settings.baseDir, 'Benim') }]]) { const url = `${s.url}/${n}.zip`, id = await m.startEarly({ url }); await until(() => m.early.done); assert.equal(m.add({ url, early: id, ...o }), id); const it = await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA)); }
    assert.deepEqual(dosyalar(m), ['Arşivler/a.zip', 'Arşivler/b.zip', 'Benim/c.zip']); assert.equal(m.stats.count, 3); await until(() => m.stats.total >= 3 * DATA.length); assert.ok(m.stats.total < 3.2 * DATA.length);
  } finally { await m.close(); s.close(); }
});

test('vazgeçince, adres değişince ve kapanınca dosya kalmıyor', async () => {
  const s = await yavas(); let m = manager({});
  try {
    const bir = await m.startEarly({ url: s.url + '/1.zip' }); await until(() => m.early.it.partPath); await m.dropEarly('başka'); assert.ok(m.early); assert.deepEqual(klasorler(m), ['Arşivler']); await m.dropEarly(bir); assert.deepEqual([m.early, dosyalar(m), m.itemLimiters.size, m.counters.size, klasorler(m)], [null, [], 0, 0, null], 'açılan klasör de gitmeli');
    await m.startEarly({ url: s.url + '/2.zip' }); await until(() => m.early.it.partPath); const iki = m.early.it.partPath; await m.startEarly({ url: s.url + '/3.zip' }); assert.equal(fs.existsSync(iki), false); await until(() => m.early.it.partPath); assert.equal(dosyalar(m).length, 1); await m.close(); assert.deepEqual([dosyalar(m), JSON.parse(fs.readFileSync(m.file, 'utf8')).items], [[], []]);
    // Adres art arda hızla değişince yalnızca sonuncusu iner, sahipsiz indirme kalmaz.
    m = manager({}, m.root); const [x, y, z] = await Promise.all(['5', '6', '7'].map((n) => m.startEarly({ url: `${s.url}/${n}.zip` }))); assert.deepEqual([x, y, !!z], [null, null, true]); await until(() => m.early.it.partPath); const hizli = m.early.it.id; m.dropEarly(hizli); const son = m.startEarly({ url: s.url + '/8.zip' }), ara = m.startEarly({ url: s.url + '/9.zip' }); assert.deepEqual([await son, !!(await ara)], [null, true]); await until(() => m.early.it.partPath); assert.deepEqual(dosyalar(m), ['Arşivler/9.zip.lupart']); m.dropEarly(); await m.close(); assert.deepEqual(dosyalar(m), [], 'kapanış silinmekte olanı beklemeli');
    // Uygulama çökerse: yarım parça açılışta silinir.
    m = manager({}, m.root); await m.startEarly({ url: s.url + '/4.zip' }); await until(() => m.early.it.partPath); const dort = m.early.it.partPath; fs.mkdirSync(path.join(m.settings.baseDir, 'Kendi klasörüm')); m.save(); const kayit = fs.readFileSync(m.file); await m.close(); fs.writeFileSync(m.file, kayit); fs.mkdirSync(path.dirname(dort), { recursive: true }); fs.writeFileSync(dort, 'yarım'); m = manager({}, m.root); await until(() => !fs.existsSync(dort)); assert.equal(m.items.size, 0); assert.ok(klasorler(m).includes('Kendi klasörüm'));
  } finally { await m.close(); s.close(); }
});

test('sonra indir, duran kuyruk ve dolu sıra: kaldığı yerde bekliyor, sırası gelince sürüyor', async () => {
  const s = await yavas(), m = manager({ maxConcurrent: 2, connections: 4 });
  try {
    const basla = async (n, o) => { const url = `${s.url}/${n}.zip`, id = await m.startEarly({ url }); assert.ok(id, n); await until(() => m.early.it.downloaded > 3e5); m.add({ url, early: id, ...o }); return m.items.get(id); };
    const a = await basla('a', { paused: true }); await until(() => !m.tasks.size); assert.equal(a.status, 'paused'); const at = a.downloaded; assert.ok(at > 3e5 && a.partPath);
    m.queues.push({ ...m.queues[0], id: 'gece', name: 'Gece', active: false }); const b = await basla('b', { queue: 'gece' }); await until(() => !m.tasks.size); assert.deepEqual([b.status, b.queue], ['queued', 'gece']); assert.ok(b.downloaded > 3e5);
    const c = m.items.get(m.add({ url: s.url + '/c.zip' })), d = await basla('d', {}); assert.equal(d.status, 'downloading'); assert.equal(await m.startEarly({ url: s.url + '/e.zip' }), null, 'sıra doluyken önden başlamamalı'); m.setSettings({ maxConcurrent: 1 });
    s.delay = 0; m.resume(a.id); m.setQueueActive('gece', true); await until(() => [a, b, c, d].every((i) => i.status === 'completed'), 15000); for (const i of [a, b, c, d]) assert.equal(sha(fs.readFileSync(i.path)), sha(DATA), i.name);
  } finally { await m.close(); s.close(); }
});

test('kota dolunca duruyor; uymayan onay baştan indiriyor; hata normal yoldan görünüyor; ayar kapalıysa başlamıyor', async () => {
  const hits = []; const s = await yavas({ route: (q, r) => { hits.push([q.url, q.headers.referer || '']); if (q.url === '/yok.zip') { r.writeHead(403); r.end(); return true; } return false; } }), m = manager({ retries: 0 });
  try {
    let id = await m.startEarly({ url: s.url + '/r.zip' }); await until(() => m.early.it.partPath); const eski = m.early.it.partPath; const yeni = m.add({ url: s.url + '/r.zip', early: id, headers: { Referer: 'https://sayfa.test/' } }); assert.notEqual(yeni, id); s.delay = 0; const it = await settle(m, yeni); assert.equal(it.status, 'completed'); await until(() => !fs.existsSync(eski)); assert.ok(hits.some(([u, r]) => u === '/r.zip' && r === 'https://sayfa.test/')); assert.deepEqual(dosyalar(m), ['Arşivler/r.zip']);
    id = await m.startEarly({ url: s.url + '/yok.zip' }); await until(() => m.early.failed); const bad = await settle(m, m.add({ url: s.url + '/yok.zip', early: id })); assert.deepEqual([bad.status, bad.error.status], ['error', 403]); assert.equal(m.early, null);
    assert.ok(await m.startEarly({ url: s.url + '/r.zip' }), 'biten dosya yeniden inebilir'); await m.dropEarly(); const w = m.add({ url: s.url + '/bekle.zip', paused: true }); assert.equal(await m.startEarly({ url: s.url + '/bekle.zip' }), null, 'listede bekleyen ikinci kez başlamamalı'); await m.remove([w]); await m.remove([bad.id]); m.setSettings({ earlyStart: false }); assert.equal(await m.startEarly({ url: s.url + '/k.zip' }), null); m.setSettings({ earlyStart: true });
    s.delay = 15; m.setSettings({ quota: { on: true, mb: 1, hours: 1 } }); await m.startEarly({ url: s.url + '/kota.zip' }); await until(() => m.quotaUntil && !m.early); await until(() => dosyalar(m).length === 1); assert.equal(await m.startEarly({ url: s.url + '/kota2.zip' }), null);
  } finally { await m.close(); s.close(); }
});
