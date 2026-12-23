'use strict';
// Huysuz sunucular, takılan bağlantılar, süresi dolan adresler, kimlik doğrulama, zamanlama
const { t, go, mgr, srv, SLOW, settle, until, sha, DATA, fs } = require('./ortak'); const assert = require('assert'); const net = require('net'); const http = require('http'); const crypto = require('crypto'); const path = require('path');
const good = (it, d = DATA) => { assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(d)); };
const big = crypto.randomBytes(24e6), sleep = (ms) => new Promise((r) => setTimeout(r, ms));

t('S1 fazla bağlantıyı RST ile kesen sunucu', async (c) => {
  const s = await srv(c, { data: big, delay: 2 }); let open = 0, rst = 0;
  const gate = net.createServer((a) => { a.on('error', () => {}); if (open >= 3) { rst++; return a.resetAndDestroy(); } open++; a.on('close', () => open--); const b = net.connect(new URL(s.url).port, '127.0.0.1'); b.on('error', () => {}); a.pipe(b); b.pipe(a); a.on('close', () => b.destroy()); b.on('close', () => a.destroy()); });
  await new Promise((r) => gate.listen(0, '127.0.0.1', r)); c(() => gate.close());
  const m = mgr(c), t0 = Date.now(), it = await settle(m, m.add({ url: `http://127.0.0.1:${gate.address().port}/a.zip` })); good(it, big);
  console.log(`        ${Date.now() - t0} ms, kesilen ${rst}, öğrenilen ${JSON.stringify(Object.values(m.hostConns))}`); assert.ok(rst < 40, 'sunucu çok zorlandı: ' + rst);
});
t('S2 fazla bağlantıyı 403 ile reddeden sunucu', async (c) => {
  const s = await srv(c, { data: big, delay: 2 }); let open = 0, no = 0; s.route = (q, r) => { if (open >= 4) { no++; r.writeHead(403); r.end(); return true; } open++; r.on('close', () => open--); return false; };
  const m = mgr(c), it = await settle(m, m.add({ url: s.url + '/a.zip' })); good(it, big); console.log('        reddedilen', no, JSON.stringify(Object.values(m.hostConns))); assert.ok(no < 40, 'çok zorladı: ' + no);
});
t('S3 fazla bağlantıya 200 + web sayfası dönen sunucu', async (c) => {
  const s = await srv(c, { data: big, delay: 2 }); let open = 0; s.route = (q, r) => { if (open >= 2) { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<html>Çok fazla bağlantı</html>'); return true; } open++; r.on('close', () => open--); return false; };
  const m = mgr(c); good(await settle(m, m.add({ url: s.url + '/a.zip' })), big);
});
t('S4 fazla bağlantıyı kabul edip hiç yanıt vermeyen sunucu', async (c) => {
  const s = await srv(c, { data: big, delay: 2 }); let open = 0; s.route = (q, r) => { if (open >= 3) return true; open++; r.on('close', () => open--); return false; };
  const m = mgr(c), t0 = Date.now(); good(await settle(m, m.add({ url: s.url + '/a.zip' })), big); const sn = (Date.now() - t0) / 1000; console.log('        ', sn, 'sn'); assert.ok(sn < 20 * SLOW, 'bekleyen bağlantılar yüzünden ' + sn + ' sn sürdü');
});
t('T1 ortada donan bağlantı hızla toparlanıyor', async (c) => {
  const s = await srv(c, { data: big, delay: 3 }); let n = 0; const orig = s.route; void orig;
  s.route = (q, r) => { if (++n === 4) { const m = /bytes=(\d+)-(\d+)/.exec(q.headers.range); if (!m) return false; r.writeHead(206, { ETag: s.etag, 'Content-Type': 'application/zip', 'Content-Range': `bytes ${m[1]}-${m[2]}/${big.length}`, 'Content-Length': m[2] - m[1] + 1 }); r.write(big.subarray(+m[1], +m[1] + 70000)); return true; } return false; };
  const m = mgr(c), t0 = Date.now(); good(await settle(m, m.add({ url: s.url + '/a.zip' })), big); const sn = (Date.now() - t0) / 1000; console.log('        ', sn, 'sn'); assert.ok(sn < 14, sn + ' sn');
});
t('T2 tek bağlantı donarsa 30 sn içinde sürüyor', async (c) => {
  const s = await srv(c, { data: big.subarray(0, 4e6), delay: 5 }); let n = 0;
  s.route = (q, r) => { if (++n === 1) { r.writeHead(206, { ETag: s.etag, 'Content-Type': 'application/zip', 'Content-Range': `bytes 0-${s.data.length - 1}/${s.data.length}`, 'Content-Length': s.data.length }); r.write(s.data.subarray(0, 50000)); return true; } return false; };
  const m = mgr(c, { connections: 1 }), t0 = Date.now(), id = m.add({ url: s.url + '/a.zip' }); await until(() => ['completed', 'error'].includes(m.items.get(id).status), 45000); good(m.items.get(id), s.data); console.log('        ', (Date.now() - t0) / 1000, 'sn');
}, 50000);
/** Sunucunun önünde açılıp kapanabilen hat: kapalıyken açık bağlantılar kopar, yenileri reddedilir. */
async function hat(c, s) {
  const all = new Set(), g = { on: true, no: 0, kes() { g.on = false; for (const x of all) x.resetAndDestroy(); } };
  const srv = net.createServer((a) => { a.on('error', () => {}); if (!g.on) { g.no++; return a.resetAndDestroy(); } all.add(a); const b = net.connect(new URL(s.url).port, '127.0.0.1'); b.on('error', () => {}); a.pipe(b); b.pipe(a); a.on('close', () => { all.delete(a); b.destroy(); }); b.on('close', () => a.destroy()); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); c(() => srv.close()); g.url = `http://127.0.0.1:${srv.address().port}`; return g;
}
for (const [ad, once] of [['T3 indirme sürerken internet 14 sn gidip gelince', 1e6], ['T4 internet yokken eklenen indirme, internet gelince', 0]]) t(`${ad} birkaç saniyede sürüyor`, async (c) => {
  const s = await srv(c, { data: big, delay: 60 }), g = await hat(c, s), m = mgr(c, { connections: 6 }); if (!once) g.kes();
  const id = m.add({ url: g.url + '/a.zip' }), it = m.items.get(id); if (once) { await until(() => it.downloaded > once); g.kes(); }
  await sleep(14000); assert.notEqual(it.status, 'error'); const at = it.downloaded, t0 = Date.now(); g.on = true; s.delay = 2; await until(() => it.downloaded > at + 1e5, 30000); const ms = Date.now() - t0;
  good(await settle(m, id), big); console.log(`        ${ms} ms sonra sürdü, kesikken ${g.no} istek`); assert.ok(ms < 5500, ms + ' ms bekledi'); assert.ok(g.no < 60, g.no + ' istek');
});
t('S5 sonlarda her isteği 6 sn reddeden sunucu: az istek, düzelince hemen sürüyor', async (c) => {
  const t0 = Date.now(); let no = 0; const s = await srv(c, { delay: 4, route: (q, r, st) => {
    if (st.hits > 16 && Date.now() - t0 < 6000) { no++; r.writeHead(503); r.end(); return true; } if (q.headers.range !== 'bytes=0-') return false;
    r.writeHead(206, { ETag: st.etag, 'Content-Range': `bytes 0-${st.data.length - 1}/${st.data.length}`, 'Content-Length': st.data.length }); let p = 0;
    const iv = setInterval(() => { if (r.destroyed) return clearInterval(iv); r.write(st.data.subarray(p, p += 12000)); }, 100); return true; // ilk bağlantı ağır akıyor
  } }), m = mgr(c, { connections: 16 });
  good(await settle(m, m.add({ url: s.url + '/a.zip' })), s.data); console.log(`        ${Date.now() - t0} ms, reddedilen ${no}`); assert.ok(no < 60, no + ' istek'); assert.ok(Date.now() - t0 < 11000);
});
t('R1 yönlendirme döngüsü açık hata verir', async (c) => { const s = await srv(c, { route: (q, r) => { r.writeHead(302, { Location: q.url === '/a.zip' ? '/b.zip' : '/a.zip' }); r.end(); return true; } }), m = mgr(c), it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.error.code, 'redirect'); });
t('R2 süresi dolan imzalı adres: asıl bağlantıdan yenisi alınır', async (c) => {
  let sig = 1, used = 0; const s = await srv(c, { data: big, delay: 3 }); s.route = (q, r) => { const u = new URL(q.url, 'http://x'); if (u.pathname === '/al') { r.writeHead(302, { Location: `/dosya.zip?imza=${sig}` }); r.end(); return true; } if (Number(u.searchParams.get('imza')) !== sig) { used++; r.writeHead(403, { 'Content-Type': 'text/html' }); r.end('<html>süresi doldu</html>'); return true; } return false; };
  const m = mgr(c), id = m.add({ url: s.url + '/al' }); await until(() => m.items.get(id).downloaded > 3e6); sig = 2; m.pause(id); await until(() => !m.tasks.size); m.resume(id); await until(() => m.items.get(id).downloaded > 8e6); sig = 3; good(await settle(m, id), big); assert.equal(m.items.get(id).name, 'dosya.zip'); console.log('        eski imzayla istek', used, JSON.stringify(Object.values(m.hostConns)));
});
t('R3 oturum çerezi isteyen yönlendirme', async (c) => {
  const s = await srv(c); let bad = 0; s.route = (q, r) => { const k = q.headers.cookie || ''; if (q.url === '/giris') { r.writeHead(302, { Location: '/dosya.zip', 'Set-Cookie': ['oturum=abc; Path=/; HttpOnly', 'eski=1; Max-Age=0'] }); r.end(); return true; } if (!/oturum=abc/.test(k) || !/uye=ş/.test(Buffer.from(k, 'latin1').toString()) || /eski/.test(k)) { bad++; r.writeHead(403); r.end(); return true; } return false; };
  const m = mgr(c); good(await settle(m, m.add({ url: s.url + '/giris', headers: { Cookie: 'uye=ş; eski=5' } }))); console.log('        çerezsiz istek', bad);
});
t('R4 çerez başka siteye gitmiyor', async (c) => { let seen = null; const b = await srv(c); b.route = (q) => { seen = [q.headers.cookie, q.headers.authorization]; return false; }; const a = await srv(c, { route: (q, r) => { r.writeHead(302, { Location: b.url.replace('127.0.0.1', 'localhost') + '/x.zip', 'Set-Cookie': 'gizli=1' }); r.end(); return true; } }); const m = mgr(c); const it = await settle(m, m.add({ url: a.url + '/x.zip', headers: { Cookie: 'k=1', Authorization: 'Bearer x' } })); if (it.status === 'completed') good(it); assert.deepEqual(seen, [undefined, undefined]); });
t('H1 Digest parolalı site + otomatik bağlantı', async (c) => {
  const md5 = (x) => crypto.createHash('md5').update(x).digest('hex'); let nonce = 'n1', reqs = 0, no = 0; const s = await srv(c, { data: big, delay: 2 });
  s.route = (q, r) => { reqs++; const a = q.headers.authorization || '', f = (k) => (new RegExp(k + '="?([^",]+)').exec(a) || [])[1]; const ok = f('nonce') === nonce && f('response') === md5(`${md5('ali:gizli yer:p"w')}:${nonce}:${f('nc')}:${f('cnonce')}:auth:${md5('GET:' + q.url)}`); if (ok) { if (reqs === 9) nonce = 'n2'; return false; } no++; r.writeHead(401, { 'WWW-Authenticate': `Digest realm="gizli yer", nonce="${nonce}", qop="auth"` }); r.end(); return true; };
  const m = mgr(c); m.setLogins([{ host: '127.0.0.1', user: 'ali', pass: 'p"w' }]); good(await settle(m, m.add({ url: s.url + '/a.zip?x=1' })), big); console.log('        istek', reqs, 'reddedilen', no);
});
t('H2 yanlış parola hemen söylenir', async (c) => { const s = await srv(c, { route: (q, r) => { r.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }); r.end(); return true; } }), m = mgr(c); m.setLogins([{ host: '127.0.0.1', user: 'a', pass: 'b' }]); const it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.deepEqual([it.error.code, it.error.status], ['http', 401]); assert.ok(s.hits < 5, s.hits + ' istek'); });
t('Z1 gece yarısını aşan kuyruk', async (c) => {
  const s = await srv(c, { delay: 20 }), m = mgr(c); const qid = m.setQueue({ name: 'gece', active: false, schedule: { on: true, from: '23:00', to: '06:00', days: [1] } }); const at = (g, h, d) => new Date(2026, 5, g, h, d); // 1 Haziran 2026 pazartesi
  const id = m.add({ url: s.url + '/a.zip', queue: qid }); const dur = () => [m.queue(qid).active, m.items.get(id).status];
  m.clock(at(1, 22, 59)); assert.deepEqual(dur(), [false, 'queued']); m.clock(at(1, 23, 0)); assert.deepEqual(dur(), [true, 'downloading']); m.clock(at(2, 3, 0)); assert.equal(m.queue(qid).active, true); m.clock(at(2, 6, 0)); assert.equal(m.queue(qid).active, false); await until(() => !m.tasks.size); assert.equal(m.items.get(id).status, 'queued'); m.clock(at(2, 23, 30)); assert.equal(m.queue(qid).active, false);
});
t('Z2 bütün gün (00:00-00:00) zamanlaması', async (c) => { const m = mgr(c), q = m.setQueue({ name: 'x', active: false, schedule: { on: true, from: '00:00', to: '00:00', days: [0, 1, 2, 3, 4, 5, 6] } }); for (const h of [0, 5, 12, 23]) { m.clock(new Date(2026, 5, 3, h, 30)); assert.equal(m.queue(q).active, true, 'saat ' + h); } });
t('Z3 bu gece başlayacak kuyruk beklerken "hepsi bitti" denmiyor (bilgisayar kapanırdı), haftaya başlayacak engellemiyor', async (c) => {
  const s = await srv(c), m = mgr(c); let bos = 0; m.on('idle', () => { bos++; }); const kur = (saat) => { const d = new Date(Date.now() + saat * 36e5); return { on: true, from: `${String(d.getHours()).padStart(2, '0')}:00`, to: `${String((d.getHours() + 1) % 24).padStart(2, '0')}:00`, days: [d.getDay()] }; };
  const q = m.setQueue({ name: 'gece', active: false, schedule: kur(4) }); m.add({ url: s.url + '/gece.zip', queue: q }); await settle(m, m.add({ url: s.url + '/a.zip' })); await new Promise((r) => setTimeout(r, 200)); assert.equal(bos, 0);
  m.setQueue({ id: q, name: 'gece', active: false, schedule: kur(72) }); await settle(m, m.add({ url: s.url + '/b.zip' })); await until(() => bos === 1); assert.equal(m.items.size, 3);
});
t('N1 boşta kapatılan keep-alive bağlantısı', async (c) => { const s = await srv(c), m = mgr(c, { connections: 1 }); for (let i = 0; i < 6; i++) { good(await settle(m, m.add({ url: `${s.url}/${i}.zip` }))); if (i % 2) s.close && await new Promise((r) => setTimeout(r, 20)); } });
t('N2 boş dosya ve tek baytlık dosya', async (c) => { for (const n of [0, 1]) { const d = big.subarray(0, n), s = await srv(c, { data: d }), m = mgr(c); s.route = n ? null : (q, r) => { if (q.headers.range) { r.writeHead(416, { 'Content-Range': 'bytes */0' }); r.end(); return true; } r.writeHead(200, { 'Content-Length': 0, 'Content-Type': 'text/plain' }); r.end(); return true; }; const it = await settle(m, m.add({ url: s.url + '/kucuk.txt' })); good(it, d); assert.equal(it.size, n); } });
t('N3 boyutu yanlış bildiren sunucu (eksik gönderiyor) sonsuza dek denemez', async (c) => { const s = await srv(c, { route: (q, r) => { r.writeHead(200, { 'Content-Length': 1000, 'Content-Type': 'application/zip' }); r.write('x'.repeat(500)); setTimeout(() => r.destroy(), 20); return true; } }), m = mgr(c, { retries: 2 }), id = m.add({ url: s.url + '/a.zip' }); m.items.get(id).autoRetry = 5; const it = await settle(m, id); assert.equal(it.status, 'error'); });
for (const [ad, ret] of [['403 ile', (r) => { r.writeHead(403); r.end(); }], ['web sayfasıyla', (r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<html>zaten indiriyorsun</html>'); }]]) t(`S6 aynı anda tek indirmeye izin veren site (${ad} reddediyor): ötekiler hata vermiyor, sırayla iniyor`, async (c) => {
  // Site indirmeyi iki ayrı sunucuya dağıtıyor; sınır ikisi için ortak. Biten indirmeyi 300 ms daha sürüyor sayıyor.
  let kim = null, son = 0; const acik = new Map(), route = (q, r) => { const f = q.url; if (kim && kim !== f && (acik.get(kim) > 0 || Date.now() - son < 300)) { ret(r); return true; } kim = f; acik.set(f, (acik.get(f) || 0) + 1); r.on('close', () => { acik.set(f, acik.get(f) - 1); son = Date.now(); }); return false; };
  const a = await srv(c, { delay: 8, route }), b = await srv(c, { delay: 8, route }), m = mgr(c, { maxConcurrent: 4 }), hata = []; m.on('failed', (i) => hata.push(i.name)); const headers = { Referer: 'https://dosyasitesi.test/indir' };
  const ids = [a, b, a].map((s, i) => m.add({ url: `${s.url}/${i}.zip`, headers })); await until(() => m.items.get(ids[1]).behind && m.items.get(ids[2]).behind); assert.deepEqual(ids.map((i) => m.items.get(i).status), ['downloading', 'queued', 'queued']); let bitti = 0; m.on('idle', () => bitti++);
  for (const i of ids) { const it = await until(() => { const x = m.items.get(i); return ['completed', 'error'].includes(x.status) && x; }, 20000); good(it); assert.equal(it.behind, false); } await until(() => bitti); assert.deepEqual([hata, bitti], [[], 1]);
});
t('S7 süresi dolmuş bağlantı: aynı sitedeki indirme bitince bir daha denenip hata olarak söyleniyor', async (c) => {
  const s = await srv(c, { delay: 8, route: (q, r) => { if (q.url !== '/eski.zip') return false; r.writeHead(403); r.end(); return true; } }), m = mgr(c), hata = []; m.on('failed', (i) => hata.push(i.name));
  const a = m.add({ url: s.url + '/yeni.zip' }), b = m.add({ url: s.url + '/eski.zip' }); await until(() => m.items.get(b).behind); assert.equal(m.items.get(a).status, 'downloading'); m.resume(b); await until(() => m.items.get(b).status === 'downloading'); await until(() => m.items.get(b).behind);
  const it = await until(() => m.items.get(b).status === 'error' && m.items.get(b), 20000); assert.deepEqual([m.items.get(a).status, it.error.status, it.behind, hata], ['completed', 403, false, ['eski.zip']]);
  const t0 = Date.now(); m.resume(b); await until(() => !m.tasks.size); assert.equal(m.items.get(b).status, 'error'); assert.ok(Date.now() - t0 < 1000, 'tek başınayken hata hemen söylenmeli');
});
go(9);
