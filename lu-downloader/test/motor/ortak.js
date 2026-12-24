'use strict';
// Motor denemelerinin ortak çatısı. Her deneme bağımsızdır; biri düşse de diğerleri sürer. SEC=desen yalnızca uyanları çalıştırır.
const h = require('../helpers'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawn, spawnSync } = require('child_process');
const WIN = process.platform === 'win32', SLOW = WIN || process.env.CI ? 2.5 : 1; // Windows koşucusu iki çekirdekli
const only = process.env.SEC && new RegExp(process.env.SEC), cases = [], skipped = [];
const t = (name, fn, ms = 40000) => { if (!only || only.test(name)) cases.push([name, fn, ms * SLOW]); };
/** Ortam uygun değilse deneme sessizce geçilmez, adıyla yazılır. */
const need = (ok, why) => (ok ? t : (name) => { if (!only || only.test(name)) skipped.push(`${name} (${why})`); });
async function go(par = 6) {
  const q = cases.slice(), bad = [];
  await Promise.all(Array.from({ length: Math.max(1, Math.ceil(par / (SLOW > 1 ? 2 : 1))) }, async () => { while (q.length) {
    const [name, fn, ms] = q.shift(), t0 = Date.now(), clean = []; let to;
    try { await Promise.race([fn((c) => clean.push(c)), new Promise((_, no) => { to = setTimeout(() => no(new Error('zaman aşımı')), ms); })]); console.log(`✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} sn)`); }
    catch (e) { bad.push(name); console.log(`✗ ${name}\n    ${String(e.stack || e).split('\n').slice(0, 24).join('\n    ')}`); }
    clearTimeout(to); for (const c of clean.reverse()) { try { await c(); } catch {} } // son açılan ilk kapanır
  } }));
  for (const s of skipped) console.log('ATLANDI:', s);
  console.log(`${path.basename(process.argv[1], '.js')}: ${cases.length - bad.length} deneme geçti, ${bad.length} sorun${skipped.length ? `, ${skipped.length} atlandı` : ''}`); process.exit(bad.length ? 1 : 0);
}
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name + 'Çağrı ğüşİı ')); // Türkçe harfli, boşluklu klasör her yerde sınansın
const mgr = (clean, s, dir) => { const m = h.manager(s, dir); clean(async () => { await m.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }); return m; };
const srv = async (clean, c) => { const s = await h.server(c); clean(() => s.close()); return s; };
/** 127.0.0.1 için kendinden imzalı sertifika. */
function cert(dir) { const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'k', '-out', 'c', '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { cwd: dir /* Windows'taki openssl Türkçe harfli yolu açamıyor */, env: { ...process.env, MSYS_NO_PATHCONV: '1' } }); if (r.status) throw new Error('openssl: ' + (r.stderr || r.error)); return { key: fs.readFileSync(path.join(dir, 'k')), cert: fs.readFileSync(path.join(dir, 'c')) }; }
const imza = (dir) => (...a) => { const r = spawnSync('openssl', a, { cwd: dir, env: { ...process.env, MSYS_NO_PATHCONV: '1' } }); if (r.status) throw new Error('openssl: ' + (r.stderr || r.error)); return String(r.stdout); };
const YETKI = 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n';
/** Klasörde yeni bir kök sertifika oluşturur: kok.pem, kok.key. */
function kok(dir, ad) {
  fs.writeFileSync(path.join(dir, 'kok.ext'), YETKI); const o = imza(dir);
  o('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'kok.key', '-out', 'kok.csr', '-subj', `/CN=Lu ${ad} kok`); o('x509', '-req', '-in', 'kok.csr', '-signkey', 'kok.key', '-days', '2', '-extfile', 'kok.ext', '-out', 'kok.pem');
}
/** Klasördeki kökün altında ara sertifika ve 127.0.0.1 sertifikası. aia: ara sertifikanın, sunucunun sertifikasında yazan adresi. tam: sunucu + ara, uc: yalnızca sunucu, ara: DER. */
function zincir(dir, aia) {
  const o = imza(dir), g = (n) => fs.readFileSync(path.join(dir, n));
  fs.writeFileSync(path.join(dir, 'ara.ext'), YETKI + 'authorityKeyIdentifier=keyid\n'); fs.writeFileSync(path.join(dir, 'uc.ext'), `basicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\nauthorityKeyIdentifier=keyid\nauthorityInfoAccess=caIssuers;URI:${aia}\n`);
  for (const [n, ad, ust] of [['ara', 'Lu ara', 'kok'], ['uc', '127.0.0.1', 'ara']]) {
    o('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', n + '.key', '-out', n + '.csr', '-subj', '/CN=' + ad);
    o('x509', '-req', '-in', n + '.csr', '-CA', ust + '.pem', '-CAkey', ust + '.key', '-CAcreateserial', '-days', '2', '-extfile', n + '.ext', '-out', n + '.pem');
  }
  o('x509', '-in', 'ara.pem', '-outform', 'der', '-out', 'ara.cer'); return { key: g('uc.key'), uc: g('uc.pem'), tam: Buffer.concat([g('uc.pem'), g('ara.pem')]), ara: g('ara.cer') };
}
/** kapanan.js'i çalıştırır: is'i yaparken n. dosya işleminde ölür; 'devam' sonucu döndürür. yer: öldüğü işlem, işlemler: YAZ=1 ise hepsinin adı. */
const kapat = (is, kok, url, n, env = {}) => new Promise((bitti) => {
  const c = spawn(process.execPath, [path.join(__dirname, 'kapanan.js'), is, kok, url, String(n)], { env: { ...process.env, ...env } }); let o = '', e = ''; c.stdout.on('data', (x) => (o += x)); c.stderr.on('data', (x) => (e += x)); const to = setTimeout(() => { e = 'HATA süre doldu ' + e; c.kill('SIGKILL'); }, 60000 * SLOW);
  c.on('close', () => { clearTimeout(to); const kirli = path.join(kok, 'kirli.json'); if (!fs.existsSync(kirli)) fs.writeFileSync(kirli, '[]'); let x; try { x = JSON.parse(o); } catch {} bitti({ yer: e, hata: /HATA/.test(e) || (!n && x === undefined) ? e.slice(0, 900) || 'yanıt yok' : null, say: Number(x) || 0, sonuc: x, islemler: e.trim().split('\n') }); });
});
/**
 * İşi verilen işlemlerde keser, her kesintiden sonra yeniden açar. kes: kesintilerin türü; p program kapanıyor, e elektrik gidiyor, ikincisi açılıp toparlanırken gelir.
 * yer: kesintilerin kaçıncı işlemde geldiği; [0] ise hiç kesilmez. ilk: işin kendisi, yer: kesildiği işlemler, sonuc: en sonunda ne kaldığı.
 */
async function kesinti(is, kok, url, yer, kes, env = {}) {
  const acilis = (n) => ({ ...(kes[n] === 'e' ? { ELEKTRIK: '1' } : {}), ACILIS: String([...kes.slice(0, n + 1)].filter((x) => x === 'e').length) }), nerede = [], ilk = await kapat(is, kok, url, yer[0], env); let x = ilk; if (!yer[0] && ilk.hata) throw new Error(ilk.hata);
  for (let n = 0; n < 2 && (!n || !x.sonuc); n++) { nerede.push(x.islemler.at(-1)); x = await kapat('devam', kok, url, n ? 0 : yer[1] || 0, { ...env, ...acilis(n) }); if (x.hata) throw new Error(`${nerede.join(' + ')}: yeniden açılmadı: ${x.hata}`); }
  return { ilk, yer: nerede.join(' + '), sonuc: x.sonuc };
}
module.exports = { ...h, t, need, go, mgr, srv, fs, tmp, kapat, kesinti, cert, imza, kok, zincir, WIN, SLOW };
