'use strict';
// Bağlantısı ölen yarım indirmeye yeni bağlantı verip kaldığı yerden sürdürme.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), crypto = require('crypto');
const { DATA, sha, server, manager, until, settle } = require('./helpers');
const oku = (it) => sha(fs.readFileSync(it.path)), inen = (it) => it.segments.reduce((n, g) => n + g.p - g.s, 0);

/** Yarıda ölen bağlantı: 3 MB'tan sonra eski sunucu her isteği reddeder. Hazır olunca hata durumundaki kaydı verir. */
async function yarim(run, ek = {}, ayar = {}) {
  const s = await server({ delay: 6, ...ek }), m = manager({ connections: 4, retries: 1, ...ayar });
  try {
    const id = m.add({ url: s.url + '/film.zip?anahtar=eski', headers: { Cookie: 'oturum=eski', Referer: s.url + '/sayfa' } }), it = m.items.get(id);
    await until(() => it.downloaded > 3e6); const t0 = Date.now(); s.route = (q, r) => { r.writeHead(403); r.end(); return true; }; s.close();
    const yeni = (cfg) => server(cfg); await until(() => ['error', 'queued'].includes(it.status)); m.pause(id); await until(() => !m.tasks.size);
    await run({ m, id, it, yeni, ms: Date.now() - t0 });
  } finally { await m.close(); s.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }
}

test('yeni bağlantı: aynı dosya kaldığı yerden sürüyor, inen bölüm yeniden istenmiyor', () => yarim(async ({ m, id, it, yeni }) => {
  const s = await yeni({ etag: '"baska-etiket"' });
  try {
    const once = it.downloaded, bakis = await m.checkRenewal(id, s.url + '/film.zip?anahtar=yeni'); assert.deepEqual([bakis.differ, bakis.size, bakis.flat], ['', DATA.length, false]); assert.equal(it.downloaded, once); assert.match(it.url, /eski/);
    let giden = 0; s.route = (q, r) => { const g = /bytes=(\d+)-(\d+)/.exec(q.headers.range); giden += g ? g[2] - g[1] + 1 : DATA.length; return false; };
    await m.renew(id, { url: s.url + '/film.zip?anahtar=yeni' }); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA)); assert.equal(it.renewed, undefined);
    assert.ok(once > 3e6 && giden < DATA.length - once + 3e6, `inen ${once}, yeniden istenen ${giden}`); assert.ok(s.headers.every((h) => !h.cookie), 'eski sitenin çerezi yeni siteye gitti');
  } finally { s.close(); }
}));

test('yeni bağlantı başka dosyaysa (boyut ya da içerik) inen kısım silinmiyor, doğrusu gelince sürüyor', () => yarim(async ({ m, id, it, yeni }) => {
  const kisa = await yeni({ data: DATA.subarray(0, 5e6) }), baska = await yeni({ data: crypto.randomBytes(DATA.length) }), dogru = await yeni({}), once = it.downloaded, bas = inen(it);
  try {
    assert.equal((await m.checkRenewal(id, kisa.url + '/a.zip')).differ, 'size'); assert.equal((await m.checkRenewal(id, baska.url + '/a.zip')).differ, 'content');
    for (const s of [kisa, baska]) { await m.renew(id, { url: s.url + '/a.zip' }); await until(() => it.status === 'error'); assert.equal(it.error.code, 'differs'); assert.deepEqual([it.downloaded, inen(it), it.size], [once, bas, DATA.length]); assert.ok(fs.existsSync(it.partPath)); }
    m.resume(id); await until(() => it.status === 'error'); assert.equal(it.error.code, 'differs', 'sürdürünce denetim atlandı');
    await m.renew(id, { url: dogru.url + '/a.zip' }); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA));
  } finally { for (const s of [kisa, baska, dogru]) s.close(); }
}));

test('yeni bağlantı: ortadan başlatamayan sunucu, web sayfası, ölü adres ve baştan indirme', () => yarim(async ({ m, id, it, yeni }) => {
  const duz = await yeni({ noRange: true }), baska = crypto.randomBytes(3e6), tam = await yeni({ data: baska }), once = it.downloaded, sayfa = await yeni({ route: (q, r) => { r.writeHead(q.url === '/yok' ? 404 : 200, { 'Content-Type': 'text/html' }); r.end('<html>Süresi doldu</html>'); return true; } });
  try {
    await assert.rejects(m.checkRenewal(id, sayfa.url + '/a'), { code: 'webpage' }); await assert.rejects(m.checkRenewal(id, sayfa.url + '/yok'), { code: 'http', status: 404 }); await assert.rejects(m.checkRenewal(id, 'magnet:?xt=urn:btih:' + 'a'.repeat(40)), { code: 'url' }); await assert.rejects(m.renew(id, { url: 'bozuk' }), { code: 'url' }); assert.match(it.url, /eski/);
    await m.renew(id, { url: sayfa.url + '/a' }); await until(() => it.status === 'error'); assert.equal(it.error.code, 'webpage'); assert.equal(it.downloaded, once);
    const b = await m.checkRenewal(id, duz.url + '/a.zip'); assert.deepEqual([b.differ, b.flat], ['', true]); await m.renew(id, { url: duz.url + '/a.zip' }); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA));
    await assert.rejects(m.renew(id, { url: tam.url + '/b.zip' }), { code: 'notfound' }); // biten indirmenin bağlantısı değişmez
  } finally { for (const s of [duz, tam, sayfa]) s.close(); }
}));

test('yeni bağlantı başka dosyaya gidiyorsa istenince baştan iniyor, eski yarım dosya kalmıyor', () => yarim(async ({ m, id, it, yeni }) => {
  const baska = crypto.randomBytes(3e6), s = await yeni({ data: baska }), eski = it.partPath;
  try { await m.renew(id, { url: s.url + '/b.zip', fresh: true }); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(baska)); assert.ok(!fs.existsSync(eski)); } finally { s.close(); }
}));

test('yeni bağlantı: inerken değiştirilince ve uygulama yeniden açılınca da dosya denetleniyor', async () => {
  const s = await server({ delay: 6 }), yanlis = await server({ data: crypto.randomBytes(DATA.length) }), dogru = await server({}); let m = manager({ connections: 4 });
  try {
    const id = m.add({ url: s.url + '/a.zip' }); let it = m.items.get(id); await until(() => it.downloaded > 3e6); m.update(id, { url: yanlis.url + '/a.zip' }); await until(() => it.status === 'error'); assert.equal(it.error.code, 'differs'); const once = it.downloaded;
    await m.close(); const root = m.root; m = manager({ connections: 4 }, root); it = m.items.get(id); assert.equal(it.renewed, true); assert.equal(it.downloaded, once); m.resume(id); await until(() => it.status === 'error'); assert.equal(it.error.code, 'differs');
    m.update(id, { url: dogru.url + '/a.zip' }); m.resume(id); await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA));
  } finally { await m.close(); for (const x of [s, yanlis, dogru]) x.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }
});

test('boş alan (hep sıfır) aynı dosya sanılmıyor: karşılaştırma dolu bir bölümle yapılıyor', async () => {
  const { compare } = require('../src/core/http-task'), n = 4e6, A = Buffer.concat([crypto.randomBytes(1e6), Buffer.alloc(3e6)]), B = Buffer.concat([crypto.randomBytes(1e6), Buffer.alloc(3e6)]), s = await server({ data: B }), dir = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'lu-bos ')), p = dir + '/a.lupart';
  try { fs.writeFileSync(p, A); const it = { size: n, partPath: p, type: 'application/zip', segments: [{ s: 0, e: 999999, p: 5e5 }, { s: 1e6, e: n - 1, p: 35e5 }] }; assert.equal((await compare(it, s.url + '/a.zip', {})).differ, 'content'); s.data = A; assert.equal((await compare(it, s.url + '/a.zip', {})).differ, ''); }
  finally { s.close(); fs.rmSync(dir, { recursive: true }); }
});

test('oturumu düşen site: aynı adres tarayıcıdan yeni çerezle gelince sürüyor', async () => {
  let oturum = 'k=eski'; const s = await server({ delay: 6, route: (q, r) => { if (q.headers.cookie === oturum) return false; r.writeHead(403); r.end(); return true; } }), m = manager({ connections: 4, retries: 1 });
  try {
    const url = s.url + '/a.zip', id = m.add({ url, headers: { Cookie: oturum } }), it = m.items.get(id); await until(() => it.downloaded > 3e6); m.pause(id); await until(() => !m.tasks.size); const once = it.downloaded;
    oturum = 'k=yeni'; const headers = { Cookie: oturum }; assert.equal((await m.checkRenewal(id, url, headers)).differ, ''); await m.renew(id, { url, headers }); await settle(m, id);
    assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(oku(it), sha(DATA)); assert.ok(once > 3e6);
  } finally { await m.close(); s.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }
});
