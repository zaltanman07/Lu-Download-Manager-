'use strict';
// "İndirmen birkaç saniye içinde başlayacak" sayfaları: dosyanın adresi sayfanın içinde yazar, uygulama tarayıcı gibi oraya geçer.
const test = require('node:test'), assert = require('assert'), fs = require('fs'), { server, manager, settle, until, DATA, sha } = require('./helpers'), { exactUrl, extractLinks, kindOf } = require('../src/core/links'), { HttpTask } = require('../src/core/http-task');
const sayfa = (icerik, basi = '') => `<!doctype html><html><head><title>İndirme</title>${basi}<meta charset="utf-8" /><meta http-equiv="refresh" content="${icerik}" /></head><body>Birazdan başlayacak</body></html>`;
/** yollar: adres → sayfa metni ya da (istek, yanıt) işlevi. Ötekiler dosyayı verir. */
async function site(yollar, ek = {}) {
  const n = {}, s = await server({ ...ek, route: (q, r) => { const y = q.url; n[y] = (n[y] || 0) + 1; const p = yollar[y]; if (!p) return false; if (typeof p === 'function') { p(q, r); return true; } r.setHeader('Content-Type', 'text/html; charset=UTF-8'); r.end(p); return true; } });
  return Object.assign(s, { n });
}
const kur = async (t, yollar, ek, ayar) => { const s = await site(yollar, ek), m = manager(ayar); t.after(async () => { await m.close(); s.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }); return { s, m, indir: (yol) => settle(m, m.add({ url: s.url + yol })) }; };
const dogru = (it, ad) => { assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(it.name, ad); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA)); };

test('bekletme sayfasının gösterdiği dosya iner: ad, boyut ve parçalar doğru', async (t) => {
  const { s, m, indir } = await kur(t, { '/3.0/vlc-3.0-win64.exe': sayfa("5;URL='/ayna/vlc-3.0-win64.exe'") }, { delay: 1 }, { connections: 4 });
  const p = await m.probe(s.url + '/3.0/vlc-3.0-win64.exe'); assert.deepEqual([p.name, p.size, p.resumable], ['vlc-3.0-win64.exe', DATA.length, true]);
  dogru(await indir('/3.0/vlc-3.0-win64.exe'), 'vlc-3.0-win64.exe'); assert.ok(s.n['/ayna/vlc-3.0-win64.exe'] >= 5, 'tek bağlantıyla indi'); assert.ok(s.n['/3.0/vlc-3.0-win64.exe'] <= 3, 'sayfa her bağlantıda yeniden istendi');
});
test('adresi /download ile biten sayfa, noscript içindeki etiket, &amp; ve Refresh başlığı', async (t) => {
  const { indir } = await kur(t, {
    '/files/7z.exe/download': '<html><head><noscript><meta content="5; url=/proje/7z.exe?ts=1&amp;use_mirror=a" http-equiv=\'Refresh\'></noscript></head><body></body></html>',
    '/hazir': (q, r) => { r.writeHead(200, { 'Content-Type': 'text/html', Refresh: '3; url=/d/rapor.pdf' }); r.end('<p>Hazırlanıyor</p>'); },
    '/tirnaksiz': '<head><META HTTP-EQUIV=refresh CONTENT=0;url=dosya/film.mkv></head>', '/php': sayfa('2; url=indir.php?dosya=arsiv.rar'),
  });
  for (const [yol, ad] of [['/files/7z.exe/download', '7z.exe'], ['/hazir', 'rapor.pdf'], ['/tirnaksiz', 'film.mkv'], ['/php', 'arsiv.rar']]) dogru(await indir(yol), ad);
});
test('duraklatılınca yeniden sayfadan geçer, kaldığı yerden sürer', async (t) => {
  const { s, m } = await kur(t, { '/a.zip': sayfa('5;url=/ayna/a.zip') }, { delay: 5, left: 8e6 }, { connections: 3 }), id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id);
  await until(() => it.downloaded > 3e6); m.pause(id); await until(() => !m.tasks.size); const had = it.downloaded; let verilen = 0; delete s.left; s.delay = 0; const son = s.ranges.length; m.resume(id); dogru(await settle(m, id), 'a.zip');
  for (const r of s.ranges.slice(son)) verilen = Math.max(verilen, Number(/=(\d+)/.exec(r)[1])); assert.ok(had > 3e6 && verilen > 0, 'baştan başladı');
});
test('dosya göstermeyen sayfa eskisi gibi hata verir, boş yere istek atılmaz', async (t) => {
  const { s, indir } = await kur(t, {
    '/a/a.zip': sayfa('0;url=/giris?donus=1'), '/b/b.zip': sayfa('360'), '/c/c.zip': sayfa('1;url=/c/c.zip'), '/d/d.zip': '<html><head><!-- <meta http-equiv="refresh" content="1;url=/x/d.zip"> --></head></html>',
    '/e/e.zip': sayfa('1;url=/e/f.zip'), '/e/f.zip': sayfa('1;url=/e/e.zip'), '/f/f.zip': sayfa('1;url=javascript:alert(1)'), '/g/g.zip': sayfa('1;url=file:///etc/passwd.zip'),
  }, {}, { retries: 0 });
  for (const h of 'abcdefg') { const it = await indir(`/${h}/${h}.zip`); assert.deepEqual([it.status, it.error && it.error.code], ['error', 'webpage'], h); }
  assert.ok(!s.n['/giris?donus=1'] && !s.n['/x/d.zip'], JSON.stringify(s.n)); assert.ok(s.n['/e/e.zip'] + s.n['/e/f.zip'] <= 9, 'birbirini gösteren sayfalar arasında dönüyor: ' + JSON.stringify(s.n));
});
test('istenen web sayfasıysa bayt bayt aynısı kaydedilir', async (t) => {
  const uzun = Buffer.from(sayfa('5;url=/baska.html', '<script>var a = 1;</script>') + 'ğüşİı '.repeat(40000)), yavas = Buffer.from('<html><head>' + ' '.repeat(3e4) + '<title>Yavaş</title>' + 'x'.repeat(9e4));
  const { indir } = await kur(t, {
    '/uzun.html': uzun.toString(), '/kisa.html': '<b>a</b>',
    '/yavas.html': async (q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); for (let i = 0; i < yavas.length; i += 9999) { r.write(yavas.subarray(i, i + 9999)); await new Promise((z) => setTimeout(z, 15)); } r.end(); },
  });
  for (const [yol, b] of [['/uzun.html', uzun], ['/kisa.html', Buffer.from('<b>a</b>')], ['/yavas.html', yavas]]) { const it = await indir(yol); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.ok(fs.readFileSync(it.path).equals(b), yol); }
});
test('ön bakış sayfayı dosyadan ayırır: ek olarak yollanan .html dosyadır', async (t) => {
  const { s, m } = await kur(t, { '/sayfa': '<html><title>İndirme</title></html>', '/rapor': (q, r) => { r.writeHead(200, { 'Content-Type': 'text/html', 'Content-Disposition': 'attachment; filename="rapor.html"' }); r.end('<p>1</p>'); } }), bak = async (y) => { const p = await m.probe(s.url + y); return [p.name, p.page]; };
  assert.deepEqual([await bak('/sayfa'), await bak('/rapor'), await bak('/a.zip')], [['sayfa.html', true], ['rapor.html', false], ['a.zip', false]]);
});
test('sayfanın verdiği çerez yalnızca kendi sitesine gider', async (t) => {
  const gelen = [], ver = (hedef) => (q, r) => { r.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'izin=1; Path=/' }); r.end(sayfa('1;url=' + hedef)); }, yollar = {}, { s, indir } = await kur(t, yollar);
  const baska = await server({ route: (q) => { gelen.push(['baska', q.headers.cookie || '']); return false; } }); t.after(() => baska.close());
  Object.assign(yollar, { '/k/k.zip': ver('/ic/k.zip'), '/l/l.zip': ver(baska.url.replace('127.0.0.1', 'localhost') + '/l.zip') }); const asil = s.route; s.route = (q, r) => { if (q.url === '/ic/k.zip') gelen.push(['ic', q.headers.cookie || '']); return asil(q, r); };
  dogru(await indir('/k/k.zip'), 'k.zip'); dogru(await indir('/l/l.zip'), 'l.zip');
  assert.ok(gelen.filter(([y]) => y === 'ic').every(([, c]) => c === 'izin=1') && gelen.some(([y]) => y === 'ic'), JSON.stringify(gelen)); assert.ok(gelen.filter(([y]) => y === 'baska').length && gelen.filter(([y]) => y === 'baska').every(([, c]) => c === ''), JSON.stringify(gelen));
});
test('site tarayıcı böyle bir sayfada dosyaya sapmaz, sayfadaki bağlantıları toplar', async (t) => {
  const { s, m } = await kur(t, { '/liste.html': sayfa('5;url=/ayna/a.zip').replace('Birazdan', '<a href="/b/b.zip">b</a>') });
  const r = await m.grab({ url: s.url + '/liste.html', depth: 0 }); assert.ok(r.files.some((f) => f.url === s.url + '/b/b.zip'), JSON.stringify(r)); assert.ok(!s.n['/ayna/a.zip'], 'dosyaya saptı');
});
test('kötü niyetli sayfa uygulamayı bekletmez', async (t) => {
  const kotu = ['<meta '.repeat(20000), '<meta refresh content="'.repeat(6000), '<meta refresh content='.repeat(4000) + '>', '<!--'.repeat(30000), `<meta http-equiv=refresh content="${' '.repeat(60000)}x">`, `<meta http-equiv=refresh content="1;url=${"'".repeat(60000)}">`, `<meta refresh content${' '.repeat(60000)}>`, '<meta refresh content="1 url">'.repeat(2500)];
  const { indir } = await kur(t, Object.fromEntries(kotu.map((k, i) => [`/${i}.zip`, '<html>' + k])), {}, { retries: 0 });
  for (let i = 0; i < kotu.length; i++) { let en = 0, vur = performance.now(); const say = setInterval(() => { const x = performance.now(); en = Math.max(en, x - vur); vur = x; }, 5); const it = await indir(`/${i}.zip`); clearInterval(say); assert.equal(it.status, 'error', String(i)); assert.ok(en < 400, `${i}: ${Math.round(en)} ms dondu`); }
});
test('sayfayı yarıda bırakıp susan sunucu en çok birkaç saniye beklenir; geç gelen gerisi de eksiksiz kaydedilir', async (t) => {
  const bas = Buffer.from('<html><head><title>Giriş</title></head><body>' + 'ğ'.repeat(3000)), son = Buffer.from('ü'.repeat(2e4) + '</body></html>'), yarim = (gerisi) => (q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.write(bas); if (gerisi) setTimeout(() => r.end(son), 3300); };
  const { s, m, indir } = await kur(t, { '/a.zip': yarim(false), '/gec': yarim(true) }, {}, { retries: 0 });
  const t0 = performance.now(), [a, g, p] = await Promise.all([indir('/a.zip').then((it) => ({ it, ms: performance.now() - t0 })), indir('/gec'), m.probe(s.url + '/a.zip').then((x) => ({ x, ms: performance.now() - t0 }))]);
  assert.deepEqual([a.it.status, a.it.error.code], ['error', 'webpage']); assert.ok(a.ms < 6000 && p.ms < 6000, `${a.ms | 0} ms, ön bakış ${p.ms | 0} ms`);
  assert.equal(g.status, 'completed', JSON.stringify(g.error)); assert.equal(sha(fs.readFileSync(g.path)), sha(Buffer.concat([bas, son])));
});
test('paylaşım bağlantısı dosyanın kendisine çevrilir: Google Drive ve Dropbox', () => {
  const id = '17BHrSrwWKjYsOgTMmoqrIjDy6Fa2o_gP', D = `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, X = 'https://www.dropbox.com/scl/fi/abc123/rapor%20son.pdf?rlkey=k1';
  for (const [a, b] of [
    [`https://drive.google.com/file/d/${id}/view?usp=sharing`, D], [`https://drive.google.com/file/u/0/d/${id}/edit`, D], [`https://drive.google.com/open?id=${id}`, D], [`https://drive.google.com/uc?export=download&id=${id}`, D],
    [`https://drive.google.com/a/okul.edu.tr/file/d/${id}/view`, D], [`https://drive.google.com/file/d/${id}/view?resourcekey=0-a_b&usp=sharing`, D + '&resourcekey=0-a_b'], [D, D], [`https://docs.google.com/uc?export=download&id=${id}`, D], [D.replace('&confirm=t', '&authuser=0'), D.replace('&confirm=t', '&authuser=0&confirm=t')], [D + '&uuid=5b&at=A%3A1', D + '&uuid=5b&at=A%3A1'],
    [X + '&dl=0', X + '&dl=1'], [X, X + '&dl=1'], [X + '&dl=1', X + '&dl=1'], [X + '&raw=1', X + '&raw=1'], ['https://www.dropbox.com/s/k3/a.zip?dl=0', 'https://www.dropbox.com/s/k3/a.zip?dl=1'],
    ...['https://drive.google.com/drive/folders/1AbCdEfGhIjKl', 'https://drive.google.com/open', 'https://drive.google.com/open?id=%22%3E', 'https://drive.google.com.ornek.com/file/d/1AbCdEfGhIjKl/view', 'https://www.dropbox.com/home', 'https://docs.google.com/document/d/1AbCdEfGhIjKl/edit', 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKl/edit#gid=0', 'https://drive.google.com/drive/my-drive', 'https://ornek.com/a?dl=0'].map((x) => [x, x]),
  ]) assert.equal(exactUrl(a), b, a);
  assert.deepEqual(extractLinks(`dosya burada: https://drive.google.com/file/d/${id}/view?usp=sharing, indir`), [D]); assert.equal(kindOf(D), 'http');
});
test('yalnızca dosya veren adresten web sayfası gelirse (kota dolmuş, giriş istiyor) "tamamlandı" denmez', async () => {
  const { Readable } = require('stream'), bak = (url, type, govde, ek = {}) => { const res = Object.assign(Readable.from([Buffer.from(govde)]), { complete: false }); return HttpTask.prototype.refusePage.call({ item: { url, name: 'download' } }, res, { type, ...ek }); };
  const D = 'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKl', H = '<!DOCTYPE html><title>Google Drive - Quota exceeded</title>';
  await assert.rejects(bak(D, 'text/html', H), (e) => e.code === 'drivequota'); await assert.rejects(bak(D, 'text/html', '<html><title>Google Drive: Sign-in</title>'), (e) => e.code === 'webpage'); await bak(D, 'application/octet-stream', 'MZ'); await bak(D, 'text/html', 'MZ\x90'); await bak(D, 'text/html', H, { attachment: true }); await bak('https://ornek.com/download', 'text/html', H);
});
test('Google Drive dosya başına kota tuttuğundan tarayıcı gibi tek bağlantıyla iner; elle verilen sayıya uyulur', async (t) => {
  const { m } = await kur(t, {}), D = 'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKl', bak = (i) => { const c = m.ctx(i); return [c.connections(i), c.auto(i)]; }; m.setSettings({ connections: 12 });
  assert.deepEqual(bak({ url: D }), [1, false]); assert.deepEqual(bak({ url: D, connections: 8 }), [8, false]); assert.deepEqual(bak({ url: 'https://ornek.com/a.zip' }), [12, true]);
});
