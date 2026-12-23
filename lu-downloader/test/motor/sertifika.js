'use strict';
// Sertifikalar. HTTPS'i tarayan antivirüsler ve şirket ağları sertifikasını yalnızca bilgisayarın kendi deposuna koyar; bazı sunucular da ara sertifikasını göndermeyi unutur.
// İki durumda da tarayıcı siteyi açar; uygulama da indirebilmeli, tanınmayan sertifikaya ise hiçbir koşulda güvenmemelidir.
const o = require('./ortak'); const { t, need, go, mgr, tmp, fs, DATA, sha, until, settle, WIN } = o; const { spawn, spawnSync } = require('child_process'); const assert = require('assert'); const http = require('http'); const https = require('https'); const net = require('net'); const path = require('path');
const D = process.env.LU_KOK;
if (!D) { // kök sistem deposuna konur, deneme temiz bir ortamda yeniden başlar
  if (WIN && !process.env.CI) { console.log('ATLANDI: bilgisayarın sertifika deposuna yazdığı için yalnızca CI makinesinde çalışır'); process.exit(0); }
  const d = tmp('lu-kok-'), env = { ...process.env, LU_KOK: d }, cu = (...a) => { const r = spawnSync('certutil', a, { encoding: 'utf8', cwd: d }); if (r.status) throw new Error('certutil: ' + r.stdout + r.stderr); }; let kod = 1;
  for (const k of ['NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'SSL_CERT_DIR', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE']) delete env[k];
  o.kok(d, 'taninan'); if (WIN) cu('-addstore', '-f', 'Root', 'kok.pem'); else env.SSL_CERT_FILE = path.join(d, 'kok.pem');
  try { kod = spawnSync(process.execPath, [__filename], { env, stdio: 'inherit' }).status ?? 1; } finally { if (WIN) cu('-delstore', 'Root', o.imza(d)('x509', '-in', 'kok.pem', '-noout', '-serial').trim().split('=')[1]); fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }); }
  process.exit(kod);
}
const certs = require('../../src/core/certs'); const { launch, baseArgs } = require('../../src/core/media'); const Y = require('./yayin');
/** Ara sertifikaları dağıtan sunucu; sertifikanın içinde adresi yazar. */
const dagitici = async () => { const st = { n: 0, cer: null }, s = http.createServer((q, r) => { st.n++; r.end(st.cer); }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); s.unref(); st.url = `http://127.0.0.1:${s.address().port}/ara.cer`; return st; };
const dosyaVer = (q, r) => { const g = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = g ? +g[1] : 0, b = g && g[2] ? Math.min(+g[2], DATA.length - 1) : DATA.length - 1; r.writeHead(g ? 206 : 200, { 'Content-Type': 'application/zip', 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, ...(g ? { 'Content-Range': `bytes ${a}-${b}/${DATA.length}` } : {}) }); r.end(DATA.subarray(a, b + 1)); };
const kur = async (c, key, cert, fn = dosyaVer) => { const st = { n: 0 }, s = https.createServer({ key, cert }, (q, r) => { st.n++; fn(q, r); }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); c(() => { s.closeAllConnections(); s.close(); }); st.url = `https://127.0.0.1:${s.address().port}`; return st; };
const saglam = (it) => { assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA)); };
let Z, A;
t('S1 kökü yalnızca bilgisayarın kendi deposunda olan siteden iniyor (antivirüs, şirket ağı)', async (c) => {
  const s = await kur(c, Z.key, Z.tam), m = mgr(c, { connections: 8 }); assert.equal(certs.round(), 0); const [a, b] = await Promise.all([1, 2].map((n) => settle(m, m.add({ url: `${s.url}/${n}.zip` })))); saglam(a); saglam(b); assert.equal(certs.round(), 1); assert.equal(A.n, 0);
});
t('S2 ara sertifikasını göndermeyi unutan siteden iniyor; vekil üzerinden de', async (c) => {
  const s = await kur(c, Z.key, Z.uc), m = mgr(c, { connections: 8 }); let gecen = 0; const p = http.createServer(); p.on('connect', (q, k, head) => { gecen++; const [h, port] = q.url.split(':'), x = net.connect(port, h, () => { k.write('HTTP/1.1 200 OK\r\n\r\n'); x.write(head); x.pipe(k); k.pipe(x); }); x.on('error', () => k.destroy()); k.on('error', () => x.destroy()); });
  await new Promise((r) => p.listen(0, '127.0.0.1', r)); c(() => { p.closeAllConnections(); p.close(); });
  const v = mgr(c, { proxyMode: 'manual', proxy: `http://127.0.0.1:${p.address().port}`, connections: 4 }); const [a, b] = await Promise.all([settle(m, m.add({ url: s.url + '/a.zip' })), settle(v, v.add({ url: s.url + '/b.zip' }))]); saglam(a); saglam(b); assert.ok(gecen > 0, 'vekil kullanılmamış'); assert.ok(A.n >= 1 && A.n < 3, `ara sertifika ${A.n} kez soruldu`);
});
t('S3 kökü tanınmayan siteye güvenilmiyor: ara sertifikası bulunsa bile tek istek gitmiyor', async (c) => {
  const d = tmp('lu-yabanci-'); c(() => fs.rmSync(d, { recursive: true, force: true })); const a = await dagitici(); o.kok(d, 'yabanci'); const z = o.zincir(d, a.url); a.cer = z.ara; const m = mgr(c, { connections: 4, retries: 2 });
  for (const cert of [z.uc, z.tam, Buffer.concat([z.tam, fs.readFileSync(path.join(d, 'kok.pem'))])]) { const s = await kur(c, z.key, cert), it = await settle(m, m.add({ url: s.url + '/a.zip', headers: { Cookie: 'gizli=1' } })); assert.equal(it.error && it.error.code, 'tls', JSON.stringify([it.status, it.error])); assert.equal(s.n, 0, 'tanınmayan siteye istek gönderildi'); }
  // Dağıtıcı ara sertifika yerine kökün kendisini verirse: kök böylece tanınır hale gelmemeli.
  a.cer = o.imza(d)('x509', '-in', 'kok.pem'); const s = await kur(c, z.key, z.tam), it = await settle(m, m.add({ url: s.url + '/a.zip' })); assert.equal(it.error && it.error.code, 'tls', JSON.stringify([it.status, it.error])); assert.equal(s.n, 0);
});
const PY = ['python3', 'python'].find((p) => spawnSync(p, ['-c', 'import pyftpdlib, OpenSSL']).status === 0);
need(PY, 'pyftpdlib kurulu değil')('S4 şifreli FTP sunucusunun kökü bilgisayarın deposundaysa iniyor', async (c) => {
  const d = tmp('ftps-'); c(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); fs.mkdirSync(path.join(d, 'x')); fs.writeFileSync(path.join(d, 'x', 'a.iso'), DATA); fs.writeFileSync(path.join(d, 'ikisi'), Buffer.concat([Z.key, Z.tam]));
  const p = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const n = s.address().port; s.close(() => r(n)); }); }), x = spawn(PY, [path.join(__dirname, 'ftps.py'), path.join(d, 'x'), p, '1', path.join(d, 'ikisi')], { stdio: 'ignore' }); c(() => { x.kill(); });
  let acik = false; await until(() => { const s = net.connect(p, '127.0.0.1', () => { acik = true; s.destroy(); }); s.on('error', () => {}); return acik; }); const m = mgr(c); saglam(await settle(m, m.add({ url: `ftps://ali:pw@127.0.0.1:${p}/a.iso` })));
});
t('S5 video: yt-dlp de bilgisayarın deposundaki kökü tanıyor', async (c) => {
  const y = await Y.yayin(c), s = await kur(c, Z.key, Z.tam, y.srv.listeners('request')[0]), m = Y.mgr(c); const v = await m.inspectMedia({ url: s.url + '/ana.m3u8', headers: {} }); assert.ok(v.heights.some((h) => h.height === 360), JSON.stringify(v.heights)); const it = await Y.bitti(m, m.add({ url: s.url + '/ana.m3u8', media: { quality: '360' } })); Y.ok(it); assert.equal(Y.bak(it.path).h, 360);
}, 90000);
t('S6 video: tarayıcı taklidiyle açılan siteler de, Windows kullanıcı adı Türkçe harfli olsa bile', async (c) => {
  const y = await Y.yayin(c), ajan = [], ver = (q, r) => { ajan.push(q.headers['user-agent']); y.srv.listeners('request')[0](q, r); }, m = Y.mgr(c), ctx = m.ctx({ headers: {} }), once = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR }, d = tmp('lu-gecici-'); c(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10 }));
  const sor = async (url) => {
    const args = [...await baseArgs(ctx, { headers: {} }, url), '--extractor-args', 'generic:impersonate=chrome', '-J', '--', url + '/film.mp4']; Object.assign(process.env, { TMP: d, TEMP: d, TMPDIR: d }); let x; try { x = launch(ctx, args); } finally { for (const [k, v] of Object.entries(once)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    const o = { out: '', err: '' }; x.stdout.on('data', (b) => { o.out += b; }); x.stderr.on('data', (b) => { o.err += b; }); o.kod = await new Promise((r) => x.on('close', r)); return o;
  };
  const a = await sor((await kur(c, Z.key, Z.tam, ver)).url); assert.equal(a.kod, 0, a.err.slice(-600)); assert.equal(JSON.parse(a.out).ext, 'mp4'); assert.match(ajan[0] || '', /Chrome\//, 'taklit edilmemiş: ' + ajan[0]);
  o.kok(d, 'yabanci'); const z = o.zincir(d, A.url), n = ajan.length, b = await sor((await kur(c, z.key, z.tam, ver)).url); assert.notEqual(b.kod, 0, 'tanınmayan siteye güvenildi'); assert.match(b.err, /certificate|SSL/i); assert.equal(ajan.length, n, 'tanınmayan siteye istek gönderildi');
}, 90000);
Promise.all([dagitici(), Y.hazirla()]).then(([a]) => { A = a; Z = o.zincir(D, a.url); a.cer = Z.ara; return go(1); });
