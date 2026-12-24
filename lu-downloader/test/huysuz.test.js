'use strict';
// Kurallara uymayan sunucular ve kötü giden ortam: dosya karışmamalı, indirme takılmamalı, inen boşa gitmemeli.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), net = require('net'), zlib = require('zlib'), crypto = require('crypto');
const { DATA, sha, server, manager, until, settle } = require('./helpers');
const { Limiter } = require('../src/core/util'), { Manager } = require('../src/core/manager');
const S = DATA.length, bekle = (ms) => new Promise((r) => setTimeout(r, ms)), oku = (it) => sha(fs.readFileSync(it.path));

/** İşi sunucu ve yöneticiyle çalıştırır, sonra ikisini de kapatır. */
async function ile(cfg, ayar, run) {
  const s = await server(cfg), m = manager(ayar);
  try { await run(s, m); } finally { await m.close(); s.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }
}
const aralik = (q) => { const g = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); return g ? [Number(g[1]), g[2] ? Number(g[2]) : S - 1] : null; };
/** İstenen aralığı elle yanıtlar. son: gönderilecek son bayt, bitir: yanıtı kapat */
function ver(st, r, a, e, { data = DATA, son = e, bas = {}, bitir = true, uzunluk = true, kod = 206, hiz = 0 } = {}) {
  r.writeHead(kod, { 'Content-Type': 'application/zip', ...(kod === 206 ? { 'Content-Range': `bytes ${a}-${son}/${S}` } : {}), ...(uzunluk ? { 'Content-Length': son - a + 1 } : {}), ...bas });
  let p = a; const pump = () => { if (r.destroyed) return; if (p > son) return bitir && r.end(); const c = data.subarray(p, Math.min(p + 65536, son + 1)); p += c.length; st.giden = (st.giden || 0) + c.length; const git = () => (hiz ? setTimeout(pump, hiz) : setImmediate(pump)); if (r.write(c)) git(); else r.once('drain', git); }; pump(); return true;
}
/** Yarıda duraklatılmış indirme */
async function yarim(m, url, inen = 3e6) { const id = m.add({ url }), it = m.items.get(id); await until(() => it.downloaded > inen); m.pause(id); await until(() => !m.tasks.size); return { id, it, vardi: it.downloaded }; }

test('sunucuda değişen dosya, sunucu If-Range\'i yok saysa da eskisine karışmıyor', () => Promise.all([
  [{ ETag: '"v1"' }, { ETag: '"v2"' }], [{ ETag: 'W/"v1"' }, { ETag: 'W/"v2"' }], [{ 'Last-Modified': 'Mon, 01 Jun 2026 10:00:00 GMT' }, { 'Last-Modified': 'Tue, 02 Jun 2026 10:00:00 GMT' }], [{}, {}],
].map(([eski, yeni]) => ile({}, { connections: 4 }, async (s, m) => {
  let bas = eski, data = DATA; s.route = (q, r) => ver(s, r, ...aralik(q), { bas, data, hiz: 6 });
  const { id, it } = await yarim(m, s.url + '/a.zip'); bas = yeni; data = crypto.randomBytes(S); m.resume(id); await settle(m, id);
  assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(data), 'iki sürüm karıştı: ' + JSON.stringify(yeni));
}))));

test('aynı dosyayı başka etiketle veren sunucularda inen kısım korunuyor', () => ile({}, { connections: 4 }, async (s, m) => {
  let n = 0; s.route = (q, r) => ver(s, r, ...aralik(q), { bas: { ETag: `"${++n}"` }, hiz: 6 });
  const { id, it, vardi } = await yarim(m, s.url + '/a.zip'); s.giden = 0; m.resume(id); await settle(m, id);
  assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA)); assert.ok(s.giden < S - vardi + 2.5e6, `inen ${vardi}, yeniden gönderilen ${s.giden}`);
}));

test('dosya indirme sürerken değişirse, etiketi yok sayan sunucuda da karışmıyor', () => ile({}, { connections: 4, retries: 1 }, async (s, m) => {
  let etiket = '"v1"', data = DATA; s.route = (q, r) => { const [a, e] = aralik(q); return ver(s, r, a, e, { son: Math.min(e, a + 4e5), bas: { ETag: etiket }, data, hiz: 6 }); };
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 3e6); etiket = '"v2"'; data = crypto.randomBytes(S); await settle(m, id);
  assert.equal(it.status, 'error', 'iki sürüm karıştı'); assert.equal(it.error.code, 'changed'); m.resume(id); await settle(m, id); assert.equal(oku(it), sha(data));
}));

test('sürdürürken 200 ile gelen hata yazısı dosya sanılmıyor, inen kısım duruyor', () => Promise.all([['application/json', '{"error":"expired"}'], ['text/plain', 'Link expired'], ['application/xml', '<Error/>']].map(([tur, yazi]) => ile({ delay: 6 }, { connections: 4, retries: 1 }, async (s, m) => {
  const { id, it, vardi } = await yarim(m, s.url + '/a.zip'); s.route = (q, r) => { r.writeHead(200, { 'Content-Type': tur }); r.end(yazi); return true; };
  m.resume(id); await settle(m, id); assert.deepEqual([it.status, it.error && it.error.code, it.downloaded], ['error', 'webpage', vardi], tur);
  s.route = null; m.resume(id); await settle(m, id); assert.equal(oku(it), sha(DATA));
}))));

test('sonraki aralıkları gzip ile saran sunucuda dosya bozulmuyor', () => ile({}, { connections: 4, retries: 1 }, async (s, m) => {
  s.route = (q, r) => { const [a, e] = aralik(q); if (s.hits === 1) return ver(s, r, a, e, { hiz: 3 }); const g = zlib.gzipSync(DATA.subarray(a, e + 1)); r.writeHead(206, { 'Content-Range': `bytes ${a}-${e}/${S}`, 'Content-Encoding': 'gzip', 'Content-Length': g.length }); r.end(g); return true; };
  const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA));
}));

test('Range başlığını reddeden sunucudan düz istekle iniyor', () => Promise.all([400, 403, 405, 500, 501].map((kod) => ile({ noRange: true }, { retries: 1 }, async (s, m) => {
  s.route = (q, r) => { if (!q.headers.range) return false; r.writeHead(kod); r.end(); return true; };
  const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.status, 'completed', kod + ' ' + JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA));
}))));

test('baştan başlayan indirme sonsuza dek yinelenmiyor: yanıt her seferinde başka yerde kesiliyor', () => ile({}, { connections: 4, retries: 2 }, async (s, m) => {
  s.route = (q, r) => { const son = s.hits % 2 ? 4e6 : 2e6; r.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': S }); r.write(DATA.subarray(0, son), () => setTimeout(() => r.destroy(), 20)); return true; };
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); it.autoRetry = 5; await until(() => ['error', 'completed'].includes(it.status), 12000); assert.equal(it.status, 'error'); assert.ok(s.hits <= 5, `${s.hits} istek`);
}));

test('internet gidince indirmelerden vazgeçilmiyor, gelince hepsi beklemeden sürüyor; yalnızca o site yanıt vermiyorsa vazgeçiliyor', () => ile({ delay: 6 }, { connections: 2, retries: 0 }, async (s, m) => {
  let site = false, net = false; const eski = [Manager.PROBE, Manager.LOOK]; Manager.PROBE = [s.url + '/var', 'http://127.0.0.1:9/']; Manager.LOOK = 60;
  s.route = (q, r) => { if (q.url === '/var' ? net : site) return false; r.destroy(); return true; };
  const dene = (l) => { for (const it of l) it.retryAt = 0; m.pump(); }, bekler = (l) => () => l.every((it) => it.status === 'queued' && it.retryAt);
  try {
    site = true; const { it: yari, vardi } = await yarim(m, s.url + '/yari.zip'); site = false;
    const l = [yari, m.items.get(m.add({ url: s.url + '/bas.zip' }))]; m.resume(yari.id);
    await until(bekler(l)); assert.equal(m.offline, false); for (const it of l) it.autoRetry = 3; dene(l); await until(() => m.offline && bekler(l)(), 8000);
    for (const it of l) it.autoRetry = 30; dene(l); await until(() => l.every((it) => it.autoRetry > 30) && bekler(l)(), 8000); // hakkı çoktan bitmişti
    net = true; await until(() => !m.offline, 4000); assert.ok(l.every((it) => it.autoRetry < 2)); net = false; await until(bekler(l));
    for (const it of l) it.autoRetry = 3; dene(l); await until(() => m.offline && bekler(l)(), 8000); // geldiği gibi gitti
    site = net = true; await until(() => l.every((it) => it.status === 'completed'), 12000); for (const it of l) assert.equal(oku(it), sha(DATA)); assert.equal(m.offline, false); assert.ok(vardi > 3e6);
    site = false; const son = m.items.get(m.add({ url: s.url + '/son.zip' })); await until(bekler([son])); son.autoRetry = 3; dene([son]); await until(bekler([son])); son.autoRetry = 5; dene([son]); await until(() => son.status === 'error', 8000); assert.equal(m.offline, false);
  } finally { [Manager.PROBE, Manager.LOOK] = eski; }
}));

test('birazdan kendiliğinden sürecek indirme varken bilgisayarın uyuması engelleniyor, iş yokken engellenmiyor', () => ile({ delay: 6 }, { connections: 2, retries: 0 }, async (s, m) => {
  const saat = (dk) => { const d = new Date(Date.now() + dk * 6e4); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }, gunler = [0, 1, 2, 3, 4, 5, 6];
  assert.equal(m.needed(), false); let kes = false; s.route = (q, r) => { if (!kes) return false; r.destroy(); return true; };
  const it = m.items.get(m.add({ url: s.url + '/a.zip' })); await until(() => it.downloaded > 1e6); assert.equal(m.needed(true), true);
  kes = true; m.pause(it.id); await until(() => !m.tasks.size); assert.equal(m.needed(), false); // kullanıcı durdurdu
  m.resume(it.id); await until(() => it.status === 'queued' && it.retryAt && !m.tasks.size); assert.equal(m.needed(true), true); m.fresh -= 37e5; assert.equal(m.needed(), false); // bir saattir veri yok
  m.pause(it.id); m.setSettings({ quota: { on: true, mb: 1, hours: 2 } }); m.quotaUse = { start: Date.now(), bytes: 5e6 }; m.resume(it.id); assert.deepEqual([it.status, m.tasks.size, m.needed(), m.needed(true)], ['queued', 0, true, false]);
  m.setSettings({ quota: { on: true, mb: 1, hours: 48 } }); assert.equal(m.needed(), false); m.setSettings({ quota: { on: false, mb: 1, hours: 1 } }); m.pause(it.id); await until(() => !m.tasks.size);
  const gece = m.setQueue({ name: 'Gece', max: 1, schedule: { on: true, from: saat(180), to: saat(240), days: gunler } }), sirada = m.items.get(m.add({ url: s.url + '/b.zip', queue: gece }));
  assert.deepEqual([sirada.status, m.tasks.size, m.needed(), m.needed(true)], ['queued', 0, true, false]);
  m.setQueue({ id: gece, name: 'Gece', max: 1, active: false, schedule: { on: true, from: saat(15 * 60), to: saat(16 * 60), days: gunler } }); assert.equal(m.needed(), false); // daha çok var
}));

test('sürdürürken dosyayı baştan gönderip inen yere varamadan kesen sunucuda deneme bitiyor', () => ile({ delay: 6 }, { connections: 2, retries: 2 }, async (s, m) => {
  const { id, it, vardi } = await yarim(m, s.url + '/a.zip', 6e6); s.hits = 0; it.autoRetry = 20;
  s.route = (q, r) => { r.writeHead(200, { 'Content-Type': 'application/zip', ETag: s.etag, 'Content-Length': S }); r.write(DATA.subarray(0, 2e6), () => setTimeout(() => r.destroy(), 20)); return true; };
  m.resume(id); it.autoRetry = 20; await until(() => it.status === 'error', 12000); assert.equal(it.downloaded, vardi); assert.ok(s.hits <= 8, `${s.hits} istek`);
}));

test('aralığın sonunu yok sayıp dosyanın sonuna dek gönderen sunucuda veri boşa gitmiyor', () => ile({}, { connections: 8 }, async (s, m) => {
  s.route = (q, r) => ver(s, r, aralik(q)[0], S - 1, { bas: { ETag: '"v1"' }, hiz: 12 });
  const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(oku(it), sha(DATA)); assert.ok(s.giden < S * 1.6, `${(s.giden / S).toFixed(2)} kat veri`);
}));

test('bütünü istenince 200, ortasından istenince 206 veren sunucuda çok bağlantı açılıyor, duraklatılan kaldığı yerden sürüyor', () => ile({}, { connections: 8 }, async (s, m) => {
  const bas = { ETag: '"v1"', 'Accept-Ranges': 'bytes' }, istek = []; let acik = 0, ust = 0; s.route = (q, r) => { const [a, e] = aralik(q) || [0, S - 1]; istek.push([a, e]); ust = Math.max(ust, ++acik); r.on('close', () => acik--); return ver(s, r, a, e, { kod: !a && e === S - 1 ? 200 : 206, bas, hiz: 12 }); };
  const hemen = m.add({ url: s.url + '/hemen.zip' }); await until(() => m.items.get(hemen).segments?.length); m.pause(hemen); await until(() => !m.tasks.size); Object.assign(m.items.get(hemen), { downloaded: 0, segments: [{ s: 0, e: S - 1, p: 0 }] }); ust = 0; m.resume(hemen); assert.equal(oku(await settle(m, hemen)), sha(DATA)); assert.ok(ust >= 7, `veri gelmeden duraklatılan: ${ust} bağlantı`);
  ust = 0; const { id, it, vardi } = await yarim(m, s.url + '/a.zip', 4e6); assert.ok(ust >= 7, `${ust} bağlantı`); await until(() => !acik); s.giden = 0; m.resume(id); await settle(m, id); assert.equal(oku(it), sha(DATA)); assert.ok(s.giden < S - vardi + 2e6, `${vardi} inmişti, ${s.giden} bayt daha indi`);
}));

test('parça verdiğini yazıp vermeyen sunucu: bir fazla istekle iniyor; ikinci isteği görünce ilkini kesen de', async () => {
  for (const kes of [false, true]) await ile({}, { connections: 8 }, async (s, m) => {
    let once = null; s.route = (q, r) => { if (kes && once) once.destroy(); once = r; return ver(s, r, 0, S - 1, { kod: 200, bas: { ETag: '"v1"', 'Accept-Ranges': 'bytes' }, hiz: 3 }); };
    const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.status, 'completed'); assert.equal(oku(it), sha(DATA)); assert.ok(s.hits <= (kes ? 3 : 2), `${s.hits} istek`); assert.ok(s.giden < S * 1.3, `${(s.giden / S).toFixed(2)} kat veri`);
  });
});

test('son baytı gönderip yanıtı kapatmayan sunucuda bitiş beklenmiyor', () => ile({}, { connections: 4 }, async (s, m) => {
  s.route = (q, r) => ver(s, r, ...aralik(q), { uzunluk: false, bitir: false }); const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id);
  await until(() => it.downloaded >= S); const t0 = Date.now(); await settle(m, id); assert.equal(oku(it), sha(DATA)); assert.ok(Date.now() - t0 < 3000, `hepsi indikten sonra ${Date.now() - t0} ms beklendi`);
}));

test('her isteğe sınırlı bayt veren sunucuda istekler arasında dinlenilmiyor', () => ile({}, { connections: 1 }, async (s, m) => {
  s.route = (q, r) => { const [a, e] = aralik(q); return ver(s, r, a, e, { son: Math.min(e, a + 2 ** 20 - 1) }); };
  const t0 = Date.now(), it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(oku(it), sha(DATA)); assert.ok(Date.now() - t0 < 2500, `12 istek ${Date.now() - t0} ms sürdü`);
}));

test('durdurulan indirmenin hız sınırında ayırdığı süre arkadakini bekletmiyor', async () => {
  const l = new Limiter(1e5), ac = new AbortController(), sira = l.take(65536).then(() => 'geçti'); const dur = Array.from({ length: 16 }, () => l.take(65536, ac.signal).catch((e) => e.code)), arkada = l.take(65536);
  await bekle(50); ac.abort(); assert.deepEqual(await Promise.all(dur), Array(16).fill('aborted')); const t0 = Date.now(); assert.equal(await sira, 'geçti'); await arkada; assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`); // 128 KB, 100 KB/sn
  const son = l.take(65536).then(() => Date.now()), t1 = Date.now(); assert.ok((await son) - t1 > 400, 'sınır aşıldı');
});

test('bağlantı sayısı indirme sürerken azaltılınca fazlası kapanıyor, inenleri kaybolmuyor', () => ile({ delay: 60 }, { connections: 16 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => s.busy >= 16); m.update(id, { connections: 2 }); await until(() => s.busy <= 2, 2500); let ust = 0; for (let i = 0; i < 50; i++) { await bekle(10); ust = Math.max(ust, s.busy); } assert.ok(ust <= 2 && it.status === 'downloading', `${ust} bağlantı, ${it.status}`);
  m.update(id, { connections: 0 }); await until(() => s.busy >= 12, 5000); m.setSettings({ connections: 1 }); await until(() => s.busy <= 1, 2500); s.delay = 0; m.setSettings({ connections: 8 }); await settle(m, id); assert.equal(oku(it), sha(DATA));
}));

test('dosya açılamayınca sunucudaki istek açık kalmıyor', () => ile({ delay: 20 }, { connections: 4 }, async (s, m) => {
  const { open } = fs.promises; fs.promises.open = (f, ...a) => (String(f).startsWith(m.root) && /lupart$/.test(f) ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' })) : open(f, ...a));
  try { const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.error.code, 'disk'); await until(() => !s.open, 1500); } finally { fs.promises.open = open; }
}));

test('diski çıkarılmış yarım dosya silinmiş sanılmıyor, disk gelince kaldığı yerden sürüyor', () => ile({ delay: 6 }, { connections: 4, retries: 1 }, async (s, m) => {
  const { id, it, vardi } = await yarim(m, s.url + '/a.zip'), parcalar = JSON.stringify(it.segments), { stat } = fs.promises;
  // Linux'ta çıkarılan disk EIO verir; Windows'ta sürücü harfi kaybolur.
  fs.promises.stat = (f, ...a) => (f === it.partPath ? Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' })) : stat(f, ...a));
  try { m.resume(id); await until(() => it.status === 'error'); assert.equal(it.error.code, 'disk'); assert.deepEqual([it.downloaded, JSON.stringify(it.segments)], [vardi, parcalar], 'inen kısım silindi'); } finally { fs.promises.stat = stat; }
  m.resume(id); await settle(m, id); assert.equal(oku(it), sha(DATA));
}));

test('inerken silinen yarım dosyaya boşuna indirilmiyor', { skip: process.platform === 'win32' }, () => ile({ delay: 120 }, { connections: 2, retries: 1 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 3e5); fs.rmSync(it.partPath); await until(() => it.status === 'error', 9000); assert.equal(it.error.code, 'disk'); assert.ok(it.downloaded < S);
  s.delay = 0; m.resume(id); await settle(m, id); assert.equal(oku(it), sha(DATA));
}));

test('önceki indirmeden kalan bağlantılar sessizce ölmüşse yenisi bir buçuk dakika beklemiyor', () => ile({}, { connections: 4 }, async (s, m) => {
  // Ağ değişince eski bağlantılar kapanmadan susar: aradaki hat onların verisini yutar.
  const hat = new Set(), srv = net.createServer((a) => { const x = { olu: false }, b = net.connect(new URL(s.url).port, '127.0.0.1'); hat.add(x); for (const k of [a, b]) k.on('error', () => {}); a.on('data', (d) => x.olu || b.write(d)); b.on('data', (d) => x.olu || a.write(d)); a.on('close', () => b.destroy()); b.on('close', () => x.olu || a.destroy()); x.kapat = () => { a.destroy(); b.destroy(); }; });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    await settle(m, m.add({ url: url + '/a.zip' })); for (const x of hat) x.olu = true;
    const t0 = Date.now(), it = await settle(m, m.add({ url: url + '/b.zip' })).catch(() => null); assert.ok(it && Date.now() - t0 < 15000, `${Date.now() - t0} ms`); assert.equal(oku(it), sha(DATA));
  } finally { for (const x of hat) x.kapat(); srv.close(); }
}));

test('duraklatınca küçülen dosya: 416 ile gelen web sayfası hata sayılmıyor, yenisi iniyor', () => ile({}, { connections: 1, retries: 1 }, async (s, m) => {
  let data = DATA; s.route = (q, r) => { const [a, e] = aralik(q), n = data.length; if (a >= n) { r.writeHead(416, { 'Content-Type': 'text/html', 'Content-Range': `bytes */${n}` }); return r.end('<html>416</html>'); } return ver(s, r, a, Math.min(e, n - 1), { data, hiz: 6, bas: { ETag: `W/"${n}"`, 'Content-Range': `bytes ${a}-${Math.min(e, n - 1)}/${n}` } }); };
  const { id, it } = await yarim(m, s.url + '/a.zip'); data = crypto.randomBytes(1e6); m.resume(id); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(data));
}));

test('bütünüyle inen dosya yerine konamadıysa sürdürünce yeniden inmiyor', () => ile({ noRange: true }, { connections: 4 }, async (s, m) => {
  const { rename } = fs.promises; let kilit = true; fs.promises.rename = (a, b) => (kilit && /lupart$/.test(a) ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' })) : rename(a, b));
  try {
    const id = m.add({ url: s.url + '/a.zip' }), it = await settle(m, id); assert.equal(it.status, 'error'); const n = s.hits; kilit = false;
    m.resume(id); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA)); assert.equal(s.hits, n, 'dosya baştan indi');
  } finally { fs.promises.rename = rename; }
}));

test('bütün boyu bildirmeyen 206 yanıtında dosyanın yalnızca başı inip tamamlandı sayılmıyor', () => Promise.all(['yıldız', 'aralıksız', 'çok parçalı'].map((tur) => ile({}, { connections: 4, retries: 1 }, async (s, m) => {
  s.route = (q, r) => {
    const g = aralik(q); if (!g) return false; const a = g[0], e = Math.min(g[1], a + 1048575);
    if (tur === 'çok parçalı') { r.writeHead(206, { 'Content-Type': 'multipart/byteranges; boundary=S' }); r.write(`--S\r\nContent-Range: bytes ${a}-${e}/${S}\r\n\r\n`); r.write(DATA.subarray(a, e + 1)); return r.end('\r\n--S--\r\n'); }
    r.writeHead(206, { 'Content-Type': 'application/zip', 'Content-Length': e - a + 1, ...(tur === 'yıldız' ? { 'Content-Range': `bytes ${a}-${e}/*` } : {}) }); return r.end(DATA.subarray(a, e + 1));
  };
  const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(it.size, S, tur); assert.equal(oku(it), sha(DATA), tur);
}))));

test('gövdesiz 202 ve 204 yanıtı boş dosya sayılmıyor, inen kısım duruyor', () => Promise.all([[202, { 'Content-Length': 0 }], [204, {}]].map(([kod, bas]) => ile({ delay: 6 }, { connections: 4, retries: 1 }, async (s, m) => {
  const bos = (q, r) => { r.writeHead(kod, bas); r.end(); return true; }, { id, it, vardi } = await yarim(m, s.url + '/a.zip'); s.route = bos;
  const yeni = await settle(m, m.add({ url: s.url + '/b.zip' })); assert.deepEqual([yeni.status, yeni.error && yeni.error.status], ['error', kod], 'boş dosya tamamlandı sayıldı');
  m.resume(id); await settle(m, id); assert.deepEqual([it.status, it.downloaded], ['error', vardi], 'inen kısım gitti'); s.route = null; m.resume(id); await settle(m, id); assert.equal(oku(it), sha(DATA));
}))));

test('eşitlemede gelen hata yazısı eldeki sağlam dosyanın yerine geçmiyor', () => Promise.all([['text/plain', 'Link expired'], ['application/json', '{"error":"expired"}'], ['application/xml', '<Error/>']].map(([tur, yazi]) => ile({}, {}, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = await settle(m, id), yol = it.path; m.update(id, { syncHours: 1 });
  s.route = (q, r) => { r.writeHead(200, { 'Content-Type': tur, 'Content-Length': yazi.length }); r.end(yazi); return true; };
  await m.checkSync(Date.now() + 37e5); await until(() => !m.tasks.size && ['completed', 'error'].includes(it.status));
  assert.equal(sha(fs.readFileSync(yol)), sha(DATA), tur); assert.deepEqual([it.status, it.path], ['completed', yol], tur);
}))));
