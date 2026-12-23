'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const { DATA, sha, server, manager, until, settle, zipOf } = require('./helpers'); const { sparse } = require('../src/core/util');

function t(name, cfg, settings, fn) {
  test(name, async () => { const s = await server(cfg), m = manager(settings); try { await fn(s, m); } finally { await m.close(); s.close(); } });
}
const good = (it, data = DATA) => { assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(data)); assert.equal(it.size, data.length); };

t('çok bağlantılı indirme bozulmadan birleşir', { delay: 2 }, { connections: 8 }, async (s, m) => {
  const it = await settle(m, m.add({ url: s.url + '/a.zip' })); good(it);
  assert.ok(s.peak >= 6, `eşzamanlı bağlantı: ${s.peak}`); assert.equal(it.category, 'archives'); assert.match(it.path, /Arşivler/);
});
t('parça desteklemeyen sunucu', { noRange: true }, {}, async (s, m) => good(await settle(m, m.add({ url: s.url + '/a.zip' }))));
t('boyutu bilinmeyen (chunked) akış', { noRange: true, chunked: true }, {}, async (s, m) => good(await settle(m, m.add({ url: s.url + '/a.zip' }))));
t('kopan bağlantılar kaldığı yerden sürer', { dropEvery: 2 }, { connections: 6 }, async (s, m) => good(await settle(m, m.add({ url: s.url + '/a.zip' }))));
t('bağlantı sınırı koyan sunucuya uyar', { maxConn: 2, delay: 2 }, { connections: 16 }, async (s, m) => good(await settle(m, m.add({ url: s.url + '/a.zip' }))));
t('duraklat / devam et indirilen kısmı korur', { delay: 10 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id);
  await until(() => it.downloaded > 3e6); m.pause(id); await until(() => !m.tasks.size);
  const at = it.downloaded; assert.ok(at < DATA.length); assert.equal(it.status, 'paused');
  s.delay = 0; s.ranges.length = 0; m.resume(id); good(await settle(m, id)); assert.ok(!s.ranges.includes('bytes=0-'));
});
t('duraklatıp hemen sürdürmek kaybolmaz', { delay: 5 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }); await until(() => m.items.get(id).downloaded > 1e6);
  for (let i = 0; i < 6; i++) { m.pause(id); m.resume(id); await new Promise((r) => setTimeout(r, i * 7)); }
  s.delay = 0; good(await settle(m, id));
});
t('çalışırken bağlantı sayısı ve hız sınırı değişir', { delay: 8 }, { connections: 2 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }); await until(() => m.items.get(id).downloaded > 1e6); m.update(id, { connections: 10 }); await until(() => s.open >= 9);
  m.update(id, { limitKB: 50000 }); s.delay = 0; good(await settle(m, id));
});
t('süresi dolan bağlantı yenilenince kaldığı yerden sürer', { delay: 8 }, { connections: 4, retries: 1 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip?t=eski' }), it = m.items.get(id); await until(() => it.downloaded > 3e6); m.pause(id); await until(() => !m.tasks.size);
  s.route = (q, r) => { if (!q.url.includes('eski')) return false; r.writeHead(403); r.end(); return true; }; m.resume(id); await until(() => it.status === 'error'); assert.equal(it.error.status, 403);
  s.delay = 0; s.ranges.length = 0; m.update(id, { url: s.url + '/a.zip?t=yeni' }); m.resume(id); good(await settle(m, id)); assert.ok(!s.ranges.includes('bytes=0-'));
});
t('uygulama kapanıp açılınca devam eder', { delay: 10 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip', headers: { Cookie: 'gizli=1' } }); await until(() => m.items.get(id).downloaded > 3e6); await m.close();
  assert.ok(!fs.readFileSync(m.file, 'utf8').includes('gizli=1'));
  s.delay = 0; s.ranges.length = 0; const m2 = manager({}, m.root);
  try { assert.equal(m2.items.get(id).headers.Cookie, 'gizli=1'); good(await settle(m2, id)); assert.ok(!s.ranges.includes('bytes=0-')); } finally { await m2.close(); }
});
t('sunucudaki dosya değişirse parçalar karışmaz', { delay: 10 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }); await until(() => m.items.get(id).downloaded > 2e6); m.pause(id); await until(() => !m.tasks.size);
  s.data = Buffer.from(DATA).reverse(); s.etag = '"v2"'; s.delay = 0; m.resume(id); good(await settle(m, id), s.data);
});
t('hız sınırı', {}, { limitOn: true, limitKB: 4096 }, async (s, m) => {
  const t0 = Date.now(); good(await settle(m, m.add({ url: s.url + '/a.zip' }))); const sec = (Date.now() - t0) / 1000; assert.ok(sec > 2.5 && sec < 4.5, `${sec}s`);
});
t('yönlendirmede çerez başka siteye sızmaz', {}, {}, async (s, m) => {
  const r = await server({ route: (q, res) => { res.writeHead(302, { Location: s.url + '/son.zip' }); res.end(); return true; } });
  const it = await settle(m, m.add({ url: r.url.replace('127.0.0.1', 'localhost') + '/x', headers: { Cookie: 'a=1' } })); r.close(); good(it);
  assert.equal(it.name, 'son.zip'); assert.equal(r.headers[0].cookie, 'a=1'); assert.ok(s.headers.every((h) => !h.cookie));
});
t('dosya adı, gzip ve çakışma', { route: (q, r) => { r.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Disposition': "attachment; filename*=UTF-8''T%C3%BCrk%C3%A7e%20%2F%20belge.pdf" }); r.end(zlib.gzipSync('merhaba')); return true; } }, {}, async (s, m) => {
  const a = await settle(m, m.add({ url: s.url + '/1' })), b = await settle(m, m.add({ url: s.url + '/2' }));
  assert.equal(a.name, 'Türkçe _ belge.pdf'); assert.equal(fs.readFileSync(a.path, 'utf8'), 'merhaba'); assert.equal(b.name, 'Türkçe _ belge (2).pdf'); assert.equal(a.category, 'documents');
});
t('doğrulama özeti', {}, {}, async (s, m) => {
  good(await settle(m, m.add({ url: s.url + '/a.zip', checksum: sha(DATA) })));
  const bad = await settle(m, m.add({ url: s.url + '/b.zip', checksum: 'a'.repeat(64) })); assert.equal(bad.error.code, 'checksum'); assert.deepEqual(fs.readdirSync(bad.dir), ['a.zip']);
});
t('ayna sunucu birlikte kullanılır, bozuk ayna elenir', { delay: 3 }, { connections: 6 }, async (s, m) => {
  const a = await server({ delay: 3, etag: '"baska"' }), b = await server({ data: DATA.subarray(5) });
  good(await settle(m, m.add({ url: s.url + '/a.zip', mirrors: [a.url + '/a.zip', b.url + '/a.zip'] }))); a.close(); b.close(); assert.ok(a.hits > 0); assert.ok(b.hits <= 6);
});
t('404 hemen hata verir', { route: (q, r) => { r.writeHead(404); r.end(); return true; } }, {}, async (s, m) => { const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.error.status, 404); });
t('boş dosya', { route: (q, r) => { if (q.headers.range) { r.writeHead(416); } else r.writeHead(200, { 'Content-Length': 0 }); r.end(); return true; } }, {}, async (s, m) => { const it = await settle(m, m.add({ url: s.url + '/bos.txt' })); assert.equal(it.status, 'completed'); assert.equal(it.size, 0); });
t('eşzamanlı indirme sınırı ve silme', { delay: 100 }, { maxConcurrent: 2 }, async (s, m) => {
  const ids = [1, 2, 3, 4].map((n) => m.add({ url: `${s.url}/${n}.zip` })); await until(() => m.items.get(ids[0]).downloaded > 1e5); assert.equal(m.tasks.size, 2);
  await m.remove([ids[0]]); assert.equal(m.tasks.size, 2); assert.ok(!fs.readdirSync(m.items.get(ids[1]).dir).includes('1.zip.lupart'));
  assert.throws(() => m.add({ url: s.url + '/2.zip' }), { code: 'duplicate' });
});
t('zip kendiliğinden açılır, klasör dışına yazan arşiv reddedilir', {}, { extractZip: true }, async (s, m) => {
  const make = (n) => { s.data = zipOf(n, 'ok'); };
  make('a/b.txt'); let it = await settle(m, m.add({ url: s.url + '/paket.zip' })); assert.equal(fs.readFileSync(path.join(it.extracted, 'a/b.txt'), 'utf8'), 'ok');
  make('../../kotu.txt'); it = await settle(m, m.add({ url: s.url + '/kotu.zip' })); assert.equal(it.status, 'completed'); assert.equal(it.extracted, false);
  // Bittiği an "Arşiv açılıyor" denir, arada "Tamamlandı" görünmez; klasör açılamazsa dosya yine tamamlanmış sayılır.
  make('c.txt'); const evre = m.items.get(m.add({ url: s.url + '/evre.zip' })); while (evre.status !== 'completed') await new Promise(setImmediate); assert.equal(evre.phase, 'extracting'); await settle(m, evre.id); assert.ok(evre.extracted);
  const { claimSync } = m.names; m.names.claimSync = function (d, n) { if (n === 'ad') throw new Error('klasör yok'); return claimSync.call(this, d, n); }; try { it = await settle(m, m.add({ url: s.url + '/ad.zip' })); } finally { m.names.claimSync = claimSync; } await until(() => !m.tasks.size); assert.deepEqual([it.status, it.extracted, it.unpackTo, it.phase], ['completed', false, undefined, null]);
  assert.ok(!fs.readdirSync(m.root, { recursive: true }).some((f) => f.endsWith('kotu.txt')));
});
t('zip adları: eski Windows kod sayfası, işaretsiz UTF-8, aynı ada düşen dosyalar', {}, { extractZip: true }, async (s, m) => {
  s.data = zipOf([[Buffer.from([0x94, 0x64, 0x65, 0x76, 0x20, 0x9f, 0x75, 0x62, 0x61, 0x74, 0x2e, 0x74, 0x78, 0x74]), 'bir'], ['çalışma/ğüş.txt', 'iki'], ['Oku.txt', 'üç'], ['OKU.txt', 'dört'], ['bağ', '/etc/passwd', 0o120777]]);
  const gun = s.data.indexOf('PK\x01\x02'); s.data.writeUInt16LE(21135, gun + 12); s.data.writeUInt16LE(10819, gun + 14); // ilk dosya: 3 Şubat 2001 10:20:30
  const it = await settle(m, m.add({ url: s.url + '/adlar.zip' })), oku = (n) => fs.readFileSync(path.join(it.extracted, n), 'utf8');
  assert.deepEqual([oku('ödev şubat.txt'), oku('çalışma/ğüş.txt'), oku('Oku.txt'), oku('OKU (2).txt')], ['bir', 'iki', 'üç', 'dört']); assert.equal(fs.readdirSync(it.extracted).length, 4);
  const tarih = (n) => fs.statSync(path.join(it.extracted, n)).mtime; assert.equal(+tarih('ödev şubat.txt'), +new Date(2001, 1, 3, 10, 20, 30)); assert.ok(Date.now() - tarih('Oku.txt') < 60000, 'tarihi yazmayan dosya');
  assert.deepEqual((await m.zipList(s.url + '/adlar.zip')).files.map((f) => f.name), ['ödev şubat.txt', 'çalışma/ğüş.txt', 'Oku.txt', 'OKU.txt', 'bağ']);
});
test('zip açılırken kapatılırsa sonraki açılışta aynı klasöre sürer', async () => {
  const s = await server({ data: zipOf([['a.txt', 'ok'], ['b.txt', 'ok2']]) }), m = manager({ extractZip: true }); const it = await settle(m, m.add({ url: s.url + '/yarim.zip' })), dir = it.extracted;
  Object.assign(it, { extracted: null, unpackTo: dir }); fs.writeFileSync(path.join(dir, 'b.txt'), 'yar'); fs.writeFileSync(path.join(dir, 'benim.txt'), 'dokunma'); await m.close();
  const m2 = manager({ extractZip: true }, m.root), n = m2.items.get(it.id); await until(() => n.extracted && !n.phase); assert.equal(n.extracted, dir);
  assert.deepEqual(['a.txt', 'b.txt', 'benim.txt'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')), ['ok', 'ok2', 'dokunma']); await m2.close();
  // Çıkanlar bir dakika daha "kesinleşmedi" sayılır: o arada elektrik kesildiyse yeniden açılır, yalnızca uygulama kapandıysa dokunulmaz.
  for (const [elektrik, gecen] of [[true, 0], [false, 0], [false, 61000]]) {
    const st = JSON.parse(fs.readFileSync(m2.file, 'utf8')); assert.equal(st.items[0].unpackTo, dir); st.items[0].unpackedAt -= gecen; if (elektrik) st.boot -= 5000; fs.writeFileSync(m2.file, JSON.stringify(st)); fs.writeFileSync(path.join(dir, 'a.txt'), 'yar');
    const m3 = manager({ extractZip: true }, m.root), z = m3.items.get(it.id); await until(() => z.extracted && !z.phase); assert.equal(z.extracted, dir); assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), elektrik ? 'ok' : 'yar'); assert.equal(z.unpackTo, gecen ? undefined : dir); await m3.close();
  }
  s.close();
});
t('kuyruk zamanlaması', {}, {}, async (s, m) => {
  const id = m.setQueue({ name: 'Gece', schedule: { on: true, from: '23:00', to: '06:00', days: [1] } }); const q = () => m.queue(id).active;
  m.clock(new Date(2026, 0, 5, 22, 0)); assert.equal(q(), false); m.clock(new Date(2026, 0, 5, 23, 1)); assert.equal(q(), true);
  m.clock(new Date(2026, 0, 6, 5, 0)); assert.equal(q(), true); m.clock(new Date(2026, 0, 6, 6, 0)); assert.equal(q(), false); m.clock(new Date(2026, 0, 6, 23, 30)); assert.equal(q(), false);
});

// Otomatik bağlantı sayısı: bağlantı başına sınır varsa artar, hat doluysa artmaz.
function line({ perConn = Infinity, total = Infinity }) {
  const size = 60e6, body = Buffer.alloc(65536, 7), conns = new Set(); let budget = 0, at = performance.now();
  // Hız geçen süreye göre hesaplanır: yoğun makinede zamanlayıcı gecikse de hat aynı hızda kalır.
  const timer = setInterval(() => {
    const now = performance.now(), dt = Math.min(0.5, (now - at) / 1000); at = now;
    budget = Math.min(total / 2, budget + total * dt); const list = [...conns]; const share = Math.min(perConn * dt, total === Infinity ? Infinity : budget / (list.length || 1));
    for (const c of list) { if (c.r.writableNeedDrain) continue; let n = Math.min(Math.floor(share), c.left); budget -= n; c.left -= n; while (n > 0) { const k = Math.min(n, body.length); c.r.write(body.subarray(0, k)); n -= k; } if (!c.left) { conns.delete(c); c.r.end(); } }
  }, 20);
  return { stop: () => clearInterval(timer), route: (q, r, st) => {
    const [, a, b] = /bytes=(\d+)-(\d*)/.exec(q.headers.range), e = b ? +b : size - 1, c = { r, left: e - a + 1 };
    r.writeHead(206, { ETag: '"x"', 'Content-Range': `bytes ${a}-${e}/${size}`, 'Content-Length': c.left }); conns.add(c); st.peak = Math.max(st.peak, conns.size); r.on('close', () => conns.delete(c)); return true; } };
}
/** Karar gerçek hız ölçümüyle verilir; makine o an başka işle doluysa ölçüm yanılabilir. Üç turdan biri doğru çıkmalı. */
const olc = async (f) => { for (let i = 1; ; i++) try { return await f(); } catch (e) { if (i === 3) throw e; } };
test('otomatik bağlantı: kazandırıyorsa artar ve hatırlanır', () => olc(async () => {
  const l = line({ perConn: 4e5 }), s = await server({ route: l.route }), m = manager(); const id = m.add({ url: s.url + '/a.bin' });
  await until(() => m.hostConns[new URL(s.url).host]); const { n } = m.hostConns[new URL(s.url).host]; m.remove([id]); await m.close(); l.stop(); s.close(); assert.equal(n, 32); assert.ok(s.peak > 23, String(s.peak));
}));
test('otomatik bağlantı: hat doluysa boşuna artmaz', () => olc(async () => {
  const l = line({ total: 8e6 }), s = await server({ route: l.route }), m = manager(); m.add({ url: s.url + '/a.bin' });
  await until(() => m.hostConns[new URL(s.url).host]); const { n } = m.hostConns[new URL(s.url).host]; await m.close(); l.stop(); s.close(); assert.equal(n, 16);
}));
t('otomatik bağlantı: sunucu sınırı öğrenilir, dosya sağlam iner', { maxConn: 3, delay: 2 }, {}, async (s, m) => { good(await settle(m, m.add({ url: s.url + '/a.zip' }))); assert.ok(m.hostConns[new URL(s.url).host].n < 16); });

/** Seyrek işaretini taklit eder; hangi yazmanın işaretten önce, nereye yapıldığını kaydeder. */
async function ntfs(ok, fn) {
  const old = { ...sparse }, open = fs.promises.open, log = { calls: [], writes: [], on: false };
  Object.assign(sparse, { on: true, min: 1 << 20, disks: new Map(), block: 1 << 20, run: async (f, on) => { log.calls.push([path.basename(f), on]); await new Promise((r) => setTimeout(r, 250)); log.on = on && ok; return ok; } });
  fs.promises.open = async (...a) => { const h = await open(...a), w = h.write; if (/\.lupart$/.test(a[0])) h.write = (b, o, n, pos) => { log.writes.push({ pos, n, on: log.on }); return w.call(h, b, o, n, pos); }; return h; };
  const s = await server({ chunk: 16384 }), m = manager({ connections: 4 });
  try { await fn(s, m, log); } finally { Object.assign(sparse, old); fs.promises.open = open; await m.close(); s.close(); }
}
test('Windows: uzak konuma yazma seyrek işaretini bekler, işaret bitince kalkar', () => ntfs(true, async (s, m, log) => {
  for (const name of ['a.zip', 'b.zip']) { // ilki diski dener, ikincisi bildiği için beklemeden başlar
    log.writes = []; log.calls = []; log.on = false; const it = await settle(m, m.add({ url: s.url + '/' + name })); good(it);
    let top = 0; const early = log.writes.filter((w) => !w.on), far = log.writes.filter((w) => { const gap = w.pos > top; top = Math.max(top, w.pos + w.n); return gap; }); // far: arada boşluk bırakan yazmalar
    assert.ok(far.length && far.every((w) => w.on), 'uzak yazma işareti beklemedi'); assert.equal(early.length > 0, name === 'b.zip', `işaretten önce ${early.length} yazma`);
    await m.settled(it.id); assert.deepEqual(log.calls, [[name + '.lupart', true], [name, false]]); assert.equal(m.settled(it.id), undefined);
  }
}));
test('seyrek dosya tanımayan disk: parçalar sırayla dağılır, bağlantılar yeniden kullanılır', () => ntfs(false, async (s, m, log) => {
  for (const name of ['a.zip', 'b.zip']) {
    log.writes = []; log.calls = []; s.ranges = []; s.sockets = 0; const it = await settle(m, m.add({ url: s.url + '/' + name })); good(it);
    let top = 0; for (const w of log.writes) { assert.ok(w.pos <= top + 4 * sparse.block, `${w.pos} konumuna atladı, o ana dek ${top}`); top = Math.max(top, w.pos + w.n); }
    assert.ok(s.ranges.length >= 11 && s.sockets <= 8, `${s.ranges.length} istek, ${s.sockets} bağlantı`); await m.settled(it.id); assert.deepEqual(log.calls, name === 'a.zip' ? [['a.zip.lupart', true]] : []);
  }
}));
t('birlikte açılan bağlantılar tam kendi parçasını ister', { delay: 3 }, { connections: 8 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }); await until(() => s.ranges.length >= 8); const r = s.ranges.slice(1, 8).map((x) => x.match(/\d+/g).map(Number)).sort((a, b) => a[0] - b[0]);
  r.forEach(([, e], i) => assert.equal(e + 1, i < 6 ? r[i + 1][0] : DATA.length)); good(await settle(m, id));
});
for (const [connections, wait, mb] of [[6, 30, 60], [16, 400, 12]]) test(`yavaş disk (${wait} ms): okuma sürerken bellek taşmıyor, duraklatınca alınanlar yazılıyor, hiçbir bayt iki kez inmiyor`, async () => {
  const { HttpTask } = require('../src/core/http-task'), { feed } = HttpTask.prototype, { open } = fs.promises, data = require('crypto').randomBytes(mb * 2 ** 20 + 77), s = await server({ data, delay: wait / 40 }), m = manager({ connections }); let got = 0, top = 0, writes = 0;
  HttpTask.prototype.feed = function (w, c) { const rest = feed.call(this, w, c); got += c.length - (rest ? rest.length : 0); top = Math.max(top, w.held); return rest; };
  fs.promises.open = async (...a) => { const h = await open(...a), w = h.write; if (/\.lupart$/.test(a[0])) h.write = async (...x) => { writes++; await new Promise((r) => setTimeout(r, 5 + Math.random() * wait)); return w.apply(h, x); }; return h; };
  try {
    const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id);
    for (let i = 1; i < 4; i++) { s.left = data.length >> 2; await until(() => it.downloaded > i * 2e6); m.pause(id); await until(() => !m.tasks.size); assert.equal(it.downloaded, got); assert.ok(got < data.length); s.left = i < 3 ? 1 : Infinity; m.resume(id); }
    good(await settle(m, id), data); assert.equal(got, data.length); assert.ok(top <= 2 ** 21, `bir bağlantıda ${top} bayt bekledi`); assert.ok(writes < data.length / 65536, `${writes} yazma`);
  } finally { HttpTask.prototype.feed = feed; fs.promises.open = open; await m.close(); s.close(); }
});
test('parça bölünürken alınmış ama henüz yazılmamış bölüm başkasına verilmiyor', () => {
  const { HttpTask } = require('../src/core/http-task'), KB = 1024, make = (held) => { const seg = { s: 0, e: 1024 * KB - 1, p: 0 }, task = new HttpTask({ size: 1024 * KB, segments: [seg] }, { limiters: [] }); task.makeWorker(seg, null).held = held; return [task.nextSegment(0), seg]; };
  const [g, seg] = make(600 * KB); assert.ok(g.s >= 728 * KB, `${g.s / KB} KB`); assert.equal(seg.e, g.s - 1); assert.equal(g.e, 1024 * KB - 1); assert.equal(make(800 * KB)[0], null, 'kalan çok az, bölmeye değmez');
});
/** Belirli istekleri yanıtsız bırakan ya da belli bir yerden sonra susturan sunucu: kapanmaz ama veri de gelmez. */
for (const [name, slow, limit] of [['yanıtsız', -1, 1500], ['susan', 0, 3000], ['çok yavaş', 4000, 3000]]) test(`sonda ${name} bağlantının kalanını boştaki devralıyor`, async () => {
  let bad = 0; const s = await server({ delay: 4, route: (q, r, st) => {
    const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); if (!m || +m[1] < 4e6 || bad >= 3) return false;
    const a = +m[1], b = m[2] ? +m[2] : DATA.length - 1, n = b - a + 1; bad++; st.ranges.push(m[0]); if (slow < 0) return true;
    r.writeHead(206, { ETag: st.etag, 'Content-Range': `bytes ${a}-${b}/${DATA.length}`, 'Content-Length': n }); const k = Math.max(0, n - 200000); r.write(DATA.subarray(a, a + k));
    if (slow) { let p = a + k; const t = setInterval(() => { if (r.destroyed || p > b) { clearInterval(t); return r.end(); } r.write(DATA.subarray(p, Math.min(b + 1, p + slow))); p += slow; }, 100); } return true;
  } }), m = manager({ connections: 6 });
  try { const t = Date.now(), it = await settle(m, m.add({ url: s.url + '/a.zip' })), ms = Date.now() - t; good(it); assert.equal(bad, 3); assert.ok(ms < limit, `${ms} ms sürdü`); } finally { await m.close(); s.close(); }
});
test('dinlenen bağlantının parçasını başkası bitirince indirme onu beklemiyor', async () => {
  let no = 0; const s = await server({ delay: 3, route: (q, r, st) => { const m = /bytes=(\d+)-/.exec(q.headers.range || ''); if (!m || no || st.peak < 6) return false; no++; r.writeHead(503, { 'Retry-After': '9' }); r.end(); return true; } }), m = manager({ connections: 6 });
  let n = 0; Object.defineProperty(s, 'delay', { get: () => (n = (n * 7 + 3) % 41) }); // bağlantılar eşit hızda akmasın
  try { const t = Date.now(), it = await settle(m, m.add({ url: s.url + '/a.zip' })), ms = Date.now() - t; good(it); assert.equal(no, 1); assert.ok(ms < 3000, `${ms} ms sürdü`); } finally { await m.close(); s.close(); }
});
test('yeniden kullanılan bağlantı yanıtın ortasında koparsa sahipsiz istek açılmıyor', async () => {
  const { request } = require('../src/core/http'); let hits = 0; const s = await server({ route: (q, r) => {
    r.writeHead(200, { 'Content-Length': 2e5 }); if (++hits === 1) { r.end(Buffer.alloc(2e5)); return true; }
    r.write(Buffer.alloc(1e5)); setTimeout(() => q.socket.resetAndDestroy(), 50); return true;
  } }), ac = new AbortController(), read = (x) => new Promise((ok) => x.on('data', () => {}).on('close', ok));
  try {
    await read((await request(s.url + '/a', { signal: ac.signal })).res); await new Promise((r) => setTimeout(r, 30)); // bağlantı havuza dönsün
    await read((await request(s.url + '/b', { signal: ac.signal })).res); assert.equal(s.sockets, 1, 'bağlantı yeniden kullanılmadı'); await new Promise((r) => setTimeout(r, 200)); assert.equal(hits, 2);
  } finally { ac.abort(); s.close(); }
});
test('inecek yer varken herkes dinleniyorsa indirme bitmiş sayılmıyor, bitince yeni bağlantı açılmıyor', () => {
  const { HttpTask } = require('../src/core/http-task'), g = { s: 0, e: 99, p: 0 }, t = new HttpTask({ size: 100, segments: [g] }, { connections: () => 4, limiters: [], learned: () => null }), w = { seg: null, resting: true }; let done = 0, opened = 0;
  t.launch = () => { opened++; }; t.finish = () => { done++; }; t.workers.add(w); t.running = 1; t.cap = 1;
  t.fill(); assert.deepEqual([done, opened], [0, 0]); // yer dolu: dinlenen kalkınca sürecek
  g.p = 100; t.fill(); assert.equal(done, 1); g.p = 0; t.workers.clear(); t.running = 0; t.cap = Infinity; t.fill(); assert.deepEqual([done, opened], [1, 0]);
});
test('sonlarda reddedilen istek sitenin bağlantı sınırı sanılmıyor', async () => {
  // İlk bağlantı ağır akıyor; öbürleri işini bitirip onun kalanını bölüşmek isteyince sunucu bir süre "çok istek geldi" diyor
  const t0 = Date.now(), s = await server({ delay: 4, route: (q, r, st) => {
    if (st.hits > 8 && Date.now() - t0 < 2500) { r.writeHead(503); r.end(); return true; } if (q.headers.range !== 'bytes=0-') return false;
    r.writeHead(206, { ETag: st.etag, 'Content-Range': `bytes 0-${DATA.length - 1}/${DATA.length}`, 'Content-Length': DATA.length }); let p = 0;
    const t = setInterval(() => { if (r.destroyed) return clearInterval(t); r.write(DATA.subarray(p, p += 40000)); }, 100); return true;
  } }), m = manager({ connections: 8 });
  let low = 0; const id = m.add({ url: s.url + '/a.zip' }), iv = setInterval(() => { const t = m.tasks.get(id); if (t && t.cap < 8) low = t.cap; }, 20);
  try {
    good(await settle(m, id)); assert.ok(low, 'hiç bağlantı bırakılmadı');
    assert.deepEqual(Object.values(m.hostConns).filter((h) => h.cap), []);
  } finally { clearInterval(iv); await m.close(); s.close(); }
});
test('Windows: inen dosya internetten geldi diye işaretli kalıyor', { skip: process.platform !== 'win32' && 'yalnızca Windows' }, async () => {
  const mark = (f) => fs.readFileSync(f + ':Zone.Identifier', 'utf8'), web = /ZoneId=3/;
  for (const [o, path] of [[{ delay: 6 }, '/a.zip'], [{ noRange: true }, '/b.zip'], [{ delay: 6, data: require('crypto').randomBytes(3e7) }, '/c.exe']]) {
    const s = await server(o), m = manager({ connections: 6 });
    try {
      const id = m.add({ url: s.url + path }), it = m.items.get(id);
      if (o.delay) { await until(() => it.downloaded > 1e6); m.pause(id); await until(() => it.status === 'paused' && !m.tasks.has(id)); assert.match(mark(it.partPath), web); m.resume(id); }
      await settle(m, id); assert.equal(it.status, 'completed'); assert.match(mark(it.path), web);
    } finally { await m.close(); s.close(); }
  }
});
t('inen program hemen açılabiliyor', { data: fs.readFileSync(process.execPath) }, { connections: 8 }, async (s, m) => {
  const it = await settle(m, m.add({ url: s.url + (process.platform === 'win32' ? '/a.exe' : '/a.bin') })); assert.ok(m.settled(it.id)); await m.settled(it.id); fs.chmodSync(it.path, 0o755);
  assert.equal(require('child_process').execFileSync(it.path, ['-p', '6*7']).toString().trim(), '42');
});

/** Kayıt dosyasını başka bir klasörden, istenirse bilgisayar yeniden açılmış gibi yükler. */
function reopen(m, reboot) {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lu-')), st = JSON.parse(fs.readFileSync(m.file, 'utf8')); if (reboot) st.boot -= 5000;
  st.items.forEach((i) => { i.status = 'paused'; }); fs.mkdirSync(path.join(root, 'data')); fs.writeFileSync(path.join(root, 'data', 'state.json'), JSON.stringify(st)); return manager({}, root);
}
t('aniden kapanma: uygulama çökerse inenler, bilgisayar kapanırsa yalnızca diske işlenenler sayılır', { delay: 8 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id), got = async (reboot) => { const x = reopen(m, reboot), i = x.items.get(id), r = i.downloaded; assert.equal(i.live, undefined); assert.equal(r, i.segments.reduce((n, g) => n + g.p - g.s, 0)); await x.close(); return r; };
  await until(() => it.downloaded > 2e6); const a = it.downloaded; m.save(); assert.ok(await got(false) >= a); assert.equal(await got(true), 0);
  await m.tasks.get(id).checkpoint(); const b = it.downloaded; await until(() => it.downloaded > b + 1e6); m.save(); const after = await got(true); assert.ok(after >= a && after <= b, `${after}`); assert.ok(await got(false) > b);
  const c = it.downloaded; m.hurry(); assert.ok(await got(true) >= c); good(await settle(m, id));
});
t('önce program çöker, açılır açılmaz elektrik de giderse diske işlenmemiş bölüm inmiş sayılmıyor', { delay: 8 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id), kayit = (x) => { x.save(); return JSON.parse(fs.readFileSync(x.file, 'utf8')).items[0]; }, say = (l) => l.reduce((n, g) => n + g.p - g.s, 0);
  await until(() => it.downloaded > 1e6); await m.tasks.get(id).checkpoint(); const kesin = m.tasks.get(id).safe.downloaded; await until(() => it.downloaded > kesin + 1e6); m.save(); const cok = it.downloaded; m.pause(id); await until(() => !m.tasks.size);
  // m'nin kaydı duraklamadan önceki haliyle iki kez açılır: birinde hemen sürdürülür, ötekinde durur
  const st = JSON.parse(fs.readFileSync(m.file, 'utf8')); Object.assign(st.items[0], { segments: [{ s: 0, p: kesin, e: it.size - 1 }], downloaded: kesin, live: { segments: [{ s: 0, p: cok, e: it.size - 1 }], downloaded: cok } }); fs.writeFileSync(m.file, JSON.stringify(st));
  const x = reopen(m, false), y = reopen(m, false), i = x.items.get(id); assert.equal(i.downloaded, cok); assert.deepEqual([kayit(y).downloaded, kayit(y).live.downloaded], [kesin, cok]); x.resume(id); const k = kayit(x); assert.equal(say(k.segments), kesin); assert.ok(say(k.live.segments) >= cok);
  await until(() => !y.loose.size); assert.equal(kayit(y).downloaded, cok); assert.equal(kayit(y).live, undefined); await y.close(); await x.close(); // arka planda diske işlendi: artık kesin
});
t('diske işleme seyrek yapılır, uzun sürerse daha da seyrekleşir', { delay: 8 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }); await until(() => m.items.get(id).downloaded > 1e6); const task = m.tasks.get(id), old = task.checkpoint; let n = 0;
  task.checkpoint = async () => { n++; await new Promise((r) => setTimeout(r, 400)); return old.call(task); };
  await m.sync(); assert.equal(n, 0); assert.ok(task.flushAt > Date.now() + 5000); await m.sync(task.flushAt + 1); assert.equal(n, 1); assert.ok(task.flushAt - Date.now() > 19000, String(task.flushAt - Date.now())); good(await settle(m, id));
});
