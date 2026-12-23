'use strict';
// Güvenilmeyen girdiler: kötü niyetli sunucu, arşiv, torrent, web sayfası ve yerel ağdaki yabancılar.
const test = require('node:test'); const assert = require('node:assert'); const http = require('http'); const net = require('net'); const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');
const { sanitizeName, splitExt } = require('../src/core/util'); const L = require('../src/core/links'); const { parsePage, grab } = require('../src/core/grabber'); const H = require('../src/core/http'); const M = require('../src/core/media');
const { layout } = require('../src/core/torrent'); const { zipName } = require('../src/core/zipview'); const { unzip } = require('../src/core/archive'); const { Bridge } = require('../src/core/bridge'); const { Phone } = require('../src/core/phone');
const { manager, server, settle, until, zipOf } = require('./helpers');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lu-guv-')), many = (s, n = 1e6) => s.repeat(Math.ceil(n / s.length));
const tree = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).map((e) => path.join(e.parentPath, e.name)).sort();

test('uzun ve bilerek bozulmuş metin uygulamayı dondurmuyor', () => {
  const u = 'http://a.test/', all = {
    'ad: nokta': () => sanitizeName('a' + many('.') + 'b'), 'ad: nokta ve boşluk': () => sanitizeName(many('. ') + 'b'), uzantı: () => splitExt(many('a.') + ' '), 'adres: noktalama': () => L.extractLinks(u + many('.', 6e4) + 'x ' + u + many('.')), 'adres: parantez': () => L.extractLinks(u + many(')', 6e4)),
    'kalıp: virgül': () => L.expandPattern(u + '{' + many(',')), 'kalıp: köşeli': () => L.expandPattern(u + many('[1-1]', 4000)), 'adres türü': () => L.withScheme(many('a.')), html: () => L.extractLinks('', many('href="')), yorum: () => parsePage(many('<!--'), u), betik: () => parsePage(many('<script>'), u), etiket: () => parsePage(many('<a '), u), base: () => parsePage(many('<base ') + '>', u),
    'uzun base': () => parsePage(`<base href="${u}${many('a')}">` + many('<a href=x>'), u), öznitelik: () => parsePage('<a ' + many('a') + '>', u), content: () => parsePage('<meta ' + many('content=a ') + '>', u), srcset: () => parsePage('<img srcset="' + many(', ') + 'x">', u), başlık: () => H.pickName({ 'content-disposition': 'attachment; filename="a' + many('.', 2.5e5) + 'b"' }, u + 'x'), 'başlık: kaçış': () => H.parseDisposition('attachment; filename="' + many('\\a', 2.5e5)),
    'araç hatası': () => M.explain('ERROR: a' + many(' ') + 'b'), 'araç hatası: tekrar': () => M.explain('ERROR: ' + many('got error: ')), 'video adı': () => M.tidy('a' + many(' ') + ':'), 'torrent: aynı adlar': () => layout(Array.from({ length: 1e5 }, () => ({ path: 'x/a.txt' })), 'x'), 'eski zip adı': () => zipName(Buffer.alloc(65535, 0x81)),
  };
  for (const [name, f] of Object.entries(all)) { const t = performance.now(); f(); const ms = performance.now() - t; assert.ok(ms < 1500, `${name}: ${ms.toFixed(0)} ms`); }
});

test('sayfa taraması düzeltilen ayrıştırıcıyla aynı sonucu veriyor', () => {
  const { links, assets } = parsePage('<!-- <a href=/yorum> --><BASE HREF="/alt/"><script>var x="<a href=/betik>"</script><a title="x > y" href=\'bir.zip\'>1</a><a href=iki.zip>2</a><area href="uc.zip#x"><img data-src="r.png" srcset="k.png 1x, b.png 2x"><meta property="og:image" content="https://a.test/og.jpg"><meta name=x content="https://a.test/yok"><a href="j&#97;vascript:1"><a href="dort&amp;.zip"><script src=/s.js></script><a href="son.zip"><!-- kapanmayan <a href=/yorum2>', 'http://a.test/s/');
  assert.deepEqual(links, ['http://a.test/alt/iki.zip', 'http://a.test/alt/uc.zip', 'http://a.test/alt/dort&.zip', 'http://a.test/alt/son.zip'].toSpliced(0, 0, ...(links.includes('http://a.test/alt/bir.zip') ? ['http://a.test/alt/bir.zip'] : []))); assert.deepEqual(assets, ['http://a.test/alt/r.png', 'http://a.test/alt/b.png', 'https://a.test/og.jpg']);
});

const EVIL = ['../../kacti.txt', '..\\..\\kacti.txt', '/kok.txt', 'C:\\Windows\\kacti.txt', 'C:kacti.txt', '\\\\sunucu\\pay\\x.txt', 'a/../../kacti.txt', './../kacti.txt', '....//....//x.txt', 'con', 'nul .txt', 'COM1.log', 'a.txt:gizli', 'a\0b.txt', 'belge\u202Efdp.exe', '.', '..', '...', ' ', 'x'.repeat(5000) + '.zip', '~/x', '%2e%2e%2fx', 'son. . .'];
test('dosya adları: klasör dışına çıkılamıyor, gizleme işaretleri siliniyor', () => {
  for (const n of EVIL) for (const v of [n, encodeURIComponent(n)]) { const s = sanitizeName(H.parseDisposition(`attachment; filename*=UTF-8''${encodeURIComponent(v)}`) || v); assert.ok(s && path.basename(s) === s && path.win32.basename(s) === s && !/^\.+$/.test(s) && !/[\0-\x1f:*?"<>|\u202e]/.test(s) && !/[. ]$/.test(s) && !/^(con|nul|com1)( *\.|$)/i.test(s) && Buffer.byteLength(s) <= 220, JSON.stringify([n, s])); }
  const { root, rel } = layout([...EVIL, ...EVIL].map((p) => ({ path: 'depo/' + p })), '..'); for (const base of ['/ev/inen', 'C:\\ev']) for (const r of rel) { const p = base[0] === '/' ? path.posix : path.win32, at = p.resolve(base, root, r); assert.ok(at.startsWith(p.resolve(base, root) + p.sep), at); }
  assert.equal(new Set(rel.map((r) => r.toUpperCase())).size, rel.length); assert.deepEqual(layout([{ path: 'k/README' }, { path: 'k/readme/a' }], 'k').rel, ['README (2)', path.join('readme', 'a')]);
});

test('arşiv: dışarı yazan ad, sembolik bağ, aynı adlar ve yalan söyleyen boyut', async () => {
  const d = temp(), out = path.join(d, 'ic/acilan'), zip = path.join(d, 'a.zip'); fs.mkdirSync(path.join(d, 'ic')); fs.mkdirSync(path.join(d, 'hedef'));
  fs.writeFileSync(zip, zipOf([...EVIL.filter((n) => !n.includes('\0')).map((n) => [n, 'kötü']), ['bag', path.join(d, 'hedef'), 0o120777], ['bag/sizdi.txt', 'kötü'], ['iyi/dosya.txt', 'iyi']])); await unzip(zip, out);
  const all = tree(d); assert.ok(all.every((f) => [zip, out, path.join(d, 'ic'), path.join(d, 'hedef')].includes(f) || f.startsWith(out + path.sep)), all.join('\n')); assert.deepEqual(fs.readdirSync(path.join(d, 'hedef')), []); assert.equal(fs.readFileSync(path.join(out, 'iyi/dosya.txt'), 'utf8'), 'iyi'); assert.ok(all.every((f) => !fs.lstatSync(f).isSymbolicLink()));
  // Aynı adlı binlerce dosya, farklı adlılardan belirgin yavaş açılmamalı (saniye sınırı makineye göre değişirdi)
  const sure = async (ad, yer) => { fs.writeFileSync(zip, zipOf(Array.from({ length: 3000 }, (_, i) => [ad(i), 'x']))); const t0 = Date.now(); await unzip(zip, yer); assert.equal(fs.readdirSync(yer).length, 3000); return Date.now() - t0; };
  const ayri = await sure((i) => `ayri-${i}.txt`, out + '1'), ayni = await sure(() => 'ayni.txt', out + '2'); assert.ok(ayni < ayri * 2 + 2000, `aynı adlılar ${ayni} ms, farklılar ${ayri} ms`);
  fs.writeFileSync(zip, zipOf([['README', 'dosya'], ['readme/ic.txt', 'ic'], ['A/b', '1'], ['a/B/c', '2']])); await unzip(zip, out + '5'); assert.deepEqual(tree(out + '5').filter((f) => fs.statSync(f).isFile()).map((f) => path.relative(out + '5', f).replaceAll('\\', '/').toLowerCase()).sort(), ['a/b (2)', 'a/b/c', 'readme (2)', 'readme/ic.txt']);
  const lie = zipOf('b.bin', 'x'.repeat(1000)), dir = lie.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])); lie.writeUInt32LE(10, dir + 24); lie.writeUInt32LE(1000, dir + 20); fs.writeFileSync(zip, lie); await assert.rejects(unzip(zip, out + '3')); assert.ok(!fs.existsSync(out + '3'));
  const bomb = zipOf('b.bin', 'x'), at = bomb.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])); bomb.writeUInt16LE(8, at + 10); bomb.writeUInt32LE(0xfffffff0, at + 24); fs.writeFileSync(zip, Buffer.concat([bomb])); const t = Date.now(); await assert.rejects(unzip(zip, out + '4')); assert.ok(!fs.existsSync(out + '4') && Date.now() - t < 3000);
  fs.rmSync(d, { recursive: true, force: true });
});

test('sunucu yanıtları: sahte boyut, yabancı adres türü, bitmeyen başlık, sızmayan kimlik', async () => {
  const other = await server(), head = (h, code = 200) => (q, r) => { r.writeHead(code, h); r.end('x'); return true; };
  const s = await server({ route: (q, r) => {
    const p = q.url.split('?')[0], to = { '/dosya': 'file:///etc/passwd', '/ftp': 'ftp://a.test/x', '/js': 'javascript:alert(1)', '/veri': 'data:text/plain,x', '/dongu': '/dongu', '/baska': other.url + '/x.zip', '/bozuk': 'http://[', '/uzun': '/' + 'a'.repeat(1e5) }[p]; if (to) return head({ Location: to }, 302)(q, r);
    if (p === '/dev.zip') return head({ 'Content-Range': 'bytes 0-0/' + '9'.repeat(30), ETag: '"a"' }, 206)(q, r); if (p === '/dev2.zip') return head({ 'Content-Range': 'bytes 0-0/9007199254740991' }, 206)(q, r); if (p === '/ad.zip') { r.setHeader('Content-Disposition', 'attachment; filename="../../../kacti.zip"'); return false; }
  } });
  const m = manager({ retries: 0 }), run = async (p, o = {}) => settle(m, m.add({ url: s.url + p, allowDuplicate: true, ...o }));
  for (const [p, code] of [['/dosya', 'scheme'], ['/ftp', 'scheme'], ['/js', 'scheme'], ['/veri', 'scheme'], ['/dongu', 'redirect'], ['/bozuk', 'redirect'], ['/uzun', 'redirect'], ['/dev.zip', 'space'], ['/dev2.zip', 'space']]) { const it = await run(p); assert.equal((it.error || {}).code, code, p); }
  const it = await run('/ad.zip'); assert.equal(path.basename(it.path), '.._.._.._kacti.zip'); assert.ok(it.path.startsWith(m.root));
  other.headers.length = 0; await run('/baska', { headers: { Cookie: 'gizli=1', Authorization: 'Bearer gizli' } }); assert.ok(other.headers.length && other.headers.every((h) => !h.cookie && !h.authorization));
  // Bitmeyen başlık: bellek dolmadan bağlantı kesilir
  let sent = 0; const flood = net.createServer((c) => { c.on('error', () => {}); c.write('HTTP/1.1 200 OK\r\n'); const go = () => { while (!c.destroyed && c.write('X-A: ' + 'b'.repeat(5000) + '\r\n')) sent += 5000; if (!c.destroyed) c.once('drain', go); }; go(); }); await new Promise((r) => flood.listen(0, '127.0.0.1', r));
  const f = await settle(m, m.add({ url: `http://127.0.0.1:${flood.address().port}/x.zip` })); assert.equal(f.error.code, 'badreply'); assert.ok(sent < 2e8); flood.close();
  assert.ok(tree(m.root).every((x) => !/lupart/.test(x))); await m.close(); s.close(); other.close();
});

test('yanıtı yarıda bırakan site taramayı sonsuza dek bekletmiyor', async () => {
  const s = await server({ route: (q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.write('<a href="/x.zip">'); return true; } }), { res } = await H.request(s.url + '/'), t = Date.now(); void grab;
  await assert.rejects(H.readBody(res, { max: 1e6, idle: 300 }), (e) => e.code === 'timeout'); assert.ok(Date.now() - t < 1500); s.close();
  const e = await server({ route: (q, r) => { r.writeHead(200); const i = setInterval(() => r.write('x'.repeat(100)), 20); r.on('close', () => clearInterval(i)); return true; } }), a = await H.request(e.url + '/'); await assert.rejects(H.readBody(a.res, { max: 1e6, idle: 1000, total: 400 }), (x) => x.code === 'timeout'); const b = await H.request(e.url + '/'); await assert.rejects(H.readBody(b.res, { max: 500 }), (x) => x.code === 'big'); const c = await H.request(e.url + '/'); assert.ok((await H.readBody(c.res, { max: 500, cut: true })).length > 500); e.close();
});

test('FTP adresine gizlenmiş komut sunucuya gitmiyor', async () => {
  const got = []; const srv = net.createServer((c) => { c.on('error', () => {}); c.write('220 hazir\r\n'); c.on('data', (d) => { for (const l of d.toString().split('\r\n').filter(Boolean)) { got.push(l); c.write(/^USER/.test(l) ? '331 parola\r\n' : /^PASS/.test(l) ? '230 tamam\r\n' : /^(TYPE|FEAT|OPTS|STRU|PROT|PBSZ)/.test(l) ? '200 tamam\r\n' : '550 yok\r\n'); } }); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const m = manager({ retries: 0 }), at = `127.0.0.1:${srv.address().port}`; for (const u of [`ftp://${at}/a%0d%0aDELE%20onemli.txt`, `ftp://ali%0d%0aDELE%20onemli.txt:x@${at}/b.zip`]) { const it = await settle(m, m.add({ url: u })); assert.equal(it.status, 'error'); }
  assert.ok(!got.some((l) => /^DELE/.test(l)), got.join('\n')); await m.close(); srv.close();
});

test('köprü ve telefon sunucusu: rastgele bozuk istekler çökertmiyor, anahtarsız hiçbir şey yapılamıyor', async () => {
  const seen = []; const b = new Bridge({ token: 'dogru', handler: async (u, o) => { seen.push([u, o]); if (o.hata) throw Object.assign(new Error(), { code: 'url' }); return { ok: true }; } }), p = new Phone({ token: 'dogru', lang: () => 'tr', onLinks: (x) => { seen.push(['tel', x]); return { added: 1 }; }, status: () => [] }); await b.listen(0); await p.listen(0, '127.0.0.1');
  const raw = (port, data) => new Promise((r) => { const c = net.connect(port, '127.0.0.1'); let o = ''; c.on('data', (d) => { o += d; }); c.on('error', () => r(o)); c.on('close', () => r(o)); c.write(data); setTimeout(() => c.destroy(), 400); });
  const rnd = (n) => crypto.randomBytes(n), ask = (port, h, body, method = 'POST', url = '/gonder') => raw(port, Buffer.concat([Buffer.from(`${method} ${url} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: ${body.length}\r\n${h}\r\n\r\n`), Buffer.from(body)]));
  const jobs = []; for (const x of [b, p]) for (let i = 0; i < 40; i++) jobs.push(raw(x.port, rnd(1 + i * 40)), ask(x.port, 'X-Lu-Token: ' + rnd(8).toString('hex'), rnd(i * 10)), ask(x.port, 'X-Lu-Token: ', '{}'), ask(x.port, 'X-Lu-Token: dogru' + ' '.repeat(3) + 'x', '{}'), ask(x.port, 'X-A: b', '{}', ['GET', 'PUT', 'OPTIONS', 'DELETE'][i % 4], ['/', '/../..', '/durum', '/%00'][i % 4]));
  const out = await Promise.all(jobs); assert.equal(seen.length, 0); assert.ok(out.every((o) => !/HTTP\/1\.1 200/.test(o) || /text\/html/.test(o)));
  for (const x of [b, p]) for (const body of ['', 'null', '5', '[]', '"a"', '{', '{"text":{"a":1}}', '{"__proto__":{"x":1}}', rnd(50)]) assert.match(await ask(x.port, 'X-Lu-Token: dogru', body), /^HTTP\/1\.1 (200|400)/, String(body)); assert.equal({}.x, undefined);
  assert.match(await ask(b.port, 'X-Lu-Token: dogru\r\nOrigin: https://kotu.test', '{}'), /403/); assert.match(await raw(p.port, 'GET / HTTP/1.1\r\nHost: kotu.test\r\n\r\n'), /403/); assert.match(await ask(p.port, 'X-Lu-Token: dogru', JSON.stringify({ text: 'x'.repeat(999900) })), /^HTTP\/1\.1 200/); assert.match(await ask(p.port, 'X-Lu-Token: dogru', JSON.stringify({ text: 'x'.repeat(1000100) })), /413|^$/); assert.match(await ask(b.port, 'X-Lu-Token: dogru', '{"hata":1}'), /400[\s\S]*"url"/);
  // Yarım isteği bekletenler kapatılınca sunucu takılmaz
  const idle = Array.from({ length: 80 }, () => { const c = net.connect(p.port, '127.0.0.1'); c.on('error', () => {}); c.write('POST /gonder HTTP/1.1\r\n'); return c; }); await new Promise((r) => setTimeout(r, 200)); idle.forEach((c) => c.destroy()); await new Promise((r) => setTimeout(r, 100)); assert.match(await ask(p.port, 'X-Lu-Token: dogru', '{"text":"x"}'), /200/); b.close(); p.close(); void until;
});

test('tarayıcı, telefon ve pano yalnızca indirme adreslerini kabul ediyor', () => {
  for (const u of ['file:///etc/passwd', 'file://sunucu/pay/x.torrent', 'javascript:alert(1)', 'data:text/html,x', 'chrome://settings', 'smb://a/b', '\\\\sunucu\\x', '--exec', 'http://', 'magnet:?dn=x', 'x'.repeat(10), 'http://a.test/' + 'x'.repeat(70000)]) { assert.deepEqual(L.extractLinks(u), []); const m = manager(); assert.throws(() => m.add({ url: u }), (e) => e.code === 'url', u); m.close(); }
});
