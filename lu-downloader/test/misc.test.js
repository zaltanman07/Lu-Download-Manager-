'use strict';
const test = require('node:test'); const assert = require('node:assert'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { extractLinks, readEf2, expandPattern, kindOf, magnetName } = require('../src/core/links'); const { sanitizeName } = require('../src/core/util');
const { categorize, DEFAULT_CATEGORIES } = require('../src/core/categories'); const { parsePage } = require('../src/core/grabber'); const { Bridge } = require('../src/core/bridge');
const { manager, server, until, sha, settle, DATA } = require('./helpers');
const crypto = require('crypto');

test('panodan bağlantı çıkarma', () => {
  assert.deepEqual(extractLinks('bak (https://a.com/x_(1).zip), https://a.com/x_(1).zip ve ftp://b.com/c.iso. son magnet:?xt=urn:btih:abc&dn=x', '<a href="https://c.com/d.pdf?a=1&amp;b=2">d</a>'),
    ['https://a.com/x_(1).zip', 'ftp://b.com/c.iso', 'magnet:?xt=urn:btih:abc&dn=x', 'https://c.com/d.pdf?a=1&b=2']);
});
test('gerçek hayattan metinler: forum etiketi, kıvrık tırnak, bitişik liste, Türkçe ek, JSON', () => {
  const A = (n) => `https://a.com/${n}.zip`, D = {
    'https://a.com/1.zip,https://a.com/2.zip;https://a.com/3.zip|https://a.com/4.ziphttps://a.com/5.zip': 5, '“https://a.com/1.zip” ve ‘https://a.com/2.zip’ «https://a.com/3.zip»': 3, "https://a.com/1.zip'i ve https://a.com/2.zip’den indir (https://a.com/3.zip)hemen": 3,
    '**https://a.com/1.zip** ||https://a.com/2.zip|| ~~https://a.com/3.zip~~ _https://a.com/4.zip_': 4, 'hxxps://a.com/1.zip hXXps://a.com/2.zip h**ps://a.com/3.zip': 3, '下载：https://a.com/1.zip。另外（https://a.com/2.zip），https://a.com/3.zip、': 3,
    '[url=https://a.com/1.zip]bir[/url][url="https://a.com/2.zip"]iki[/url] [url]https://a.com/3.zip[/url] [CODE]https://a.com/4.zip[/CODE]': 4, '["https:\\/\\/a.com\\/1.zip","x\\nhttps://a.com/2.zip\\nhttps://a.com/3.zip\\n"] \\"https://a.com/4.zip\\"': 4, 'https://a.com/1.zip\u200b https://a.com/2.zip\u200e\nhttps://a.com/3.zip\ufeff': 3 };
  for (const [metin, n] of Object.entries(D)) assert.deepEqual(extractLinks(metin), Array.from({ length: n }, (_, i) => A(i + 1)), metin);
  // Bunlar bölünmemeli, kırpılmamalı
  for (const u of ['https://web.archive.org/web/2020/https://b.com/x.zip', 'https://r.com/?u=https://b.com/y.zip&k=1', 'https://a.com/x,1,2.jpg', 'https://a.com/[Grup]%20Dizi%20[1080p].mkv', 'https://youtu.be/abcdefghij_', 'https://tr.wikipedia.org/wiki/Java_(programlama_dili)', 'ftp://ad:par%40ola@a.com:2121/d/x.iso']) assert.deepEqual(extractLinks(`bak ${u} işte`), [u]);
  assert.deepEqual(extractLinks('[https://a.com/x](https://a.com/1.zip) sftp://a.com/9.zip'), ['https://a.com/x', A(1)]);
});
test("IDM'in EF2 listesi", () => {
  assert.deepEqual(readEf2('<\r\nhttps://a.com/1.zip\r\nreferer: https://a.com/p\r\ncookie: a=1; b=2\r\nUser-Agent: M/5\r\n>\r\n<\r\n  ftp://b.com/2.iso  \r\nreferer:\r\n>\r\n<\r\nyanlış\r\n>\r\n<\r\nhttps://a.com/yarım'),
    [{ url: 'https://a.com/1.zip', referer: 'https://a.com/p', cookie: 'a=1; b=2', 'user-agent': 'M/5' }, { url: 'ftp://b.com/2.iso' }]);
  assert.deepEqual(readEf2('<html>\n<a href="https://a.com/1.zip">\n</html>'), []);
});
test('magnet bağlantısının içindeki ad', () => {
  for (const [u, n] of [['magnet:?xt=urn:btih:a&dn=Bir+%C5%9Fey%20%281%29&tr=x', 'Bir şey (1)'], ['MAGNET:?DN=a/../b&xt=1', 'a_.._b'], ['magnet:?xt=1', ''], ['magnet:?dn=%E0%A4%A&xt=1', ''], ['magnet:?dn=&xt=1', ''], ['https://a.com/x.torrent?dn=b', '']]) assert.equal(magnetName(u), n, u);
});
test('toplu kalıp', () => {
  assert.deepEqual(expandPattern('h/[08-10].jpg'), ['h/08.jpg', 'h/09.jpg', 'h/10.jpg']); assert.equal(expandPattern('[1-3]{a,b}[a-c]').length, 18); assert.deepEqual(expandPattern('[1-99999999]'), []);
  assert.deepEqual(expandPattern('[3-1]'), ['3', '2', '1']);
});
test('dosya adları güvenli', () => { assert.equal(sanitizeName('../../etc/passwd'), '.._.._etc_passwd'); assert.equal(sanitizeName('CON.txt'), '_CON.txt'); assert.equal(sanitizeName('a\u202egpj.exe'), 'agpj.exe'); assert.ok(Buffer.byteLength(sanitizeName('ş'.repeat(300) + '.zip')) <= 220); assert.equal(sanitizeName('..'), 'indirme'); });
test('tür ve kategori', () => {
  assert.equal(kindOf('https://www.youtube.com/watch?v=1'), 'media'); assert.equal(kindOf('https://notyoutube.com/a.zip'), 'http'); assert.equal(kindOf('file:///etc/passwd'), null);
  const c = structuredClone(DEFAULT_CATEGORIES); c[2].hosts = ['okul.edu']; assert.equal(categorize(c, { name: 'a.mp4', url: 'https://x.okul.edu/a' }), 'documents'); assert.equal(categorize(c, { name: 'a', url: 'https://x/a', type: 'audio/x' }), 'music');
});
test('site tarayıcı ayrıştırma', () => { const r = parsePage('<base href="/k/"><!--<a href=yok.zip>--><a href="a.zip#x">a</a><img srcset="s.jpg 1x, b.jpg 2x"><a href="javascript:x">', 'https://s.com/p'); assert.deepEqual(r, { links: ['https://s.com/k/a.zip'], assets: ['https://s.com/k/b.jpg'] }); });
test('tarayıcı köprüsü yabancı istekleri reddeder', async () => {
  const got = []; const b = new Bridge({ token: 'dogru', handler: (u, x) => { got.push([u, x]); return { ok: 1 }; } }); await b.listen(0);
  const call = (headers, method = 'POST') => new Promise((r) => { const q = http.request({ port: b.port, host: '127.0.0.1', path: '/add', method, headers }, (s) => { s.resume(); r(s.statusCode); }); q.end(method === 'POST' ? '{"a":1}' : undefined); });
  assert.equal(await call({ 'x-lu-token': 'yanlis' }), 401); assert.equal(await call({ 'x-lu-token': 'dogru', origin: 'https://kotu.com' }), 403); assert.equal(await call({ 'x-lu-token': 'dogru', host: 'kotu.com' }), 403);
  assert.equal(got.length, 0); assert.equal(await call({ 'x-lu-token': 'dogru', origin: 'chrome-extension://abc' }), 200); assert.deepEqual(got, [['/add', { a: 1 }]]); b.close();
});
test('site tarama derinlikle gezer', async () => {
  const pages = { '/': '<a href="/iki">2</a><a href="/a.zip">', '/iki': '<a href="/b.pdf"><a href="https://dis.example/x">' };
  const s = await server({ route: (q, r) => { r.writeHead(pages[q.url] ? 200 : 404, { 'Content-Type': 'text/html' }); r.end(pages[q.url]); return true; } }); const m = manager();
  assert.equal((await m.grab({ url: s.url + '/', depth: 0 })).files.length, 1); assert.deepEqual((await m.grab({ url: s.url + '/', depth: 1 })).files.map((f) => f.url), [s.url + '/a.zip', s.url + '/b.pdf']); await m.close(); s.close();
});
test('site tarama: windows-1254 ve sıkıştırılmış sayfa', async () => {
  const zlib = require('zlib'), eski = Buffer.from('<a href="\xfeubat \xf6dev\xfd.zip">', 'latin1'), S = { '/ust': [{ 'Content-Type': 'text/html; charset=windows-1254' }, eski], '/ic': [{ 'Content-Type': 'text/html' }, Buffer.concat([Buffer.from('<head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-9">'), eski])], '/gz': [{ 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' }, zlib.gzipSync('<a href="şubat ödevı.zip">')] };
  const s = await server({ route: (q, r) => { r.writeHead(200, S[q.url][0]); r.end(S[q.url][1]); return true; } }), m = manager();
  for (const y of Object.keys(S)) assert.deepEqual((await m.grab({ url: s.url + y })).files.map((f) => decodeURI(f.url)), [s.url + '/şubat ödevı.zip'], y); await m.close(); s.close();
});
test('site tarama: başka ada yönlenen site, sürüm numaralı sayfa, en büyük resim', async () => {
  const S = { '/ust': '<a href="/surum/1.2">s</a><a href="/arsiv.7z.001">p</a><img srcset="/b.jpg 1024w, /b-300.jpg 300w, /b-768.jpg 768w"><img srcset="/x,y.png, /x2,y.png 2x"><a href="/a&amp;quot;b.zip">', '/surum/1.2': '<a href="/ic.zip"><a href="http://baska.example/d.html">' };
  const s = await server({ route: (q, r) => { if (q.headers.host.startsWith('127')) { r.writeHead(302, { Location: s.url.replace('127.0.0.1', 'localhost') + q.url }); r.end(); } else { r.writeHead(S[q.url] ? 200 : 404, { 'Content-Type': 'text/html' }); r.end(S[q.url]); } return true; } }), m = manager();
  assert.deepEqual((await m.grab({ url: s.url + '/ust', depth: 1 })).files.map((f) => new URL(f.url).pathname).sort(), ['/a&quot;b.zip', '/arsiv.7z.001', '/b.jpg', '/ic.zip', '/x2,y.png']); await m.close(); s.close();
});
test('torrent iki istemci arasında iner', { timeout: 40000 }, async () => {
  const WebTorrent = require('webtorrent'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-')); fs.writeFileSync(path.join(dir, 'veri.bin'), DATA);
  const seed = new WebTorrent({ dht: false, tracker: false, lsd: false, utp: false }); const t = await new Promise((r) => seed.seed(path.join(dir, 'veri.bin'), { announce: [] }, r));
  const s = await server({ route: (q, r) => { r.end(t.torrentFile); return true; } }); const m = manager();
  const id = m.add({ url: s.url + '/v.torrent' }); assert.equal(m.items.get(id).category, 'torrents');
  await until(() => m.torrentClient && m.torrentClient.torrents[0] && m.torrentClient.torrents[0].infoHash); m.torrentClient.torrents[0].addPeer('127.0.0.1:' + seed.torrentPort);
  const it = await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA)); await m.close(); s.close(); seed.destroy();
});
test('digest ve basic giriş; parola istenmeden gönderilmez', async () => {
  const md = (x) => crypto.createHash('md5').update(x).digest('hex'); const seen = [];
  const mk = (type) => server({ route: (q, r) => {
    const a = q.headers.authorization || ''; seen.push([type, a.split(' ')[0]]);
    const g = (k) => new RegExp('\\b' + k + '="?([^",]+)').exec(a)?.[1];
    if (type === 'basic' ? a === 'Basic ' + Buffer.from('ali:şifre').toString('base64') : a.startsWith('Digest') && g('response') === md(`${md('ali:oda:şifre')}:n1:${g('nc')}:${g('cnonce')}:auth:${md('GET:' + q.url)}`)) return false;
    r.writeHead(401, { 'WWW-Authenticate': type === 'basic' ? 'Basic realm="x"' : 'Digest realm="oda", nonce="n1", qop="auth", opaque="o"' }); r.end(); return true; } });
  for (const type of ['basic', 'digest']) {
    const s = await mk(type), m = manager(); m.setLogins([{ host: '127.0.0.1', user: 'ali', pass: 'şifre' }]);
    const it = await settle(m, m.add({ url: s.url + '/a.zip?x=1' })); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA));
    assert.equal(seen.find((x) => x[0] === type)[1], ''); await m.close(); s.close();
  }
});
test('kota dolunca durur, artırılınca sürer', async () => {
  const s = await server({ delay: 5 }), m = manager({ quota: { on: true, mb: 4, hours: 1 }, connections: 4 }); const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id);
  await until(() => m.quotaUntil && !m.tasks.size); assert.equal(it.status, 'queued'); assert.ok(it.downloaded < DATA.length); m.resume(id); m.start(id); assert.equal(m.tasks.size, 0);
  m.setSettings({ quota: { on: true, mb: 100, hours: 1 } }); assert.equal((await settle(m, id)).status, 'completed'); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA)); await m.close(); s.close();
});
test('eşitleme: değişen dosya aynı yere yeniden iner, değişmeyen inmez', async () => {
  const s = await server(), m = manager(); const id = m.add({ url: s.url + '/liste.zip' }), it = await settle(m, id), p = it.path; m.update(id, { syncHours: 1 });
  const h = s.hits; await m.checkSync(); assert.equal(s.hits, h); await m.checkSync(Date.now() + 37e5); assert.equal(s.hits, h + 1); assert.equal(it.status, 'completed');
  s.data = Buffer.from('yeni içerik'); s.etag = '"v2"'; await m.checkSync(Date.now() + 75e5); await until(() => it.status === 'completed' && it.size === s.data.length); assert.equal(it.path, p); assert.equal(fs.readFileSync(p, 'utf8'), 'yeni içerik'); assert.equal(fs.readdirSync(path.dirname(p)).length, 1); await m.close(); s.close();
});
test('kayıtlı tarama yalnızca yeni dosyaları indirir', async () => {
  let html = '<a href="/1.pdf"><a href="/x.zip">'; const s = await server({ route: (q, r) => { if (q.url !== '/') return false; r.setHeader('Content-Type', 'text/html'); r.end(html); return true; } }), m = manager();
  const id = m.saveProject({ url: s.url + '/', filter: 'pdf', every: 1 }); assert.equal((await m.runProject(id)).added, 1); assert.equal((await m.runProject(id)).added, 0); html += '<a href="/2.pdf">'; assert.equal((await m.runProject(id)).added, 1); assert.equal(m.items.size, 2);
  const p = m.projects[0]; s.route = (q, r) => { r.writeHead(500); r.end(); return true; }; await assert.rejects(m.runProject(id), { code: 'http' }); assert.deepEqual([p.error.code, p.error.status], ['http', 500]); assert.equal(p.found, 2); await m.close(); s.close();
});
test('ZIP içeriği indirmeden okunur', async () => {
  const z = require('./helpers').zipOf('klasör/dosya.txt', 'merhaba'), s = await server({ data: z }), m = manager(); assert.deepEqual((await m.zipList(s.url + '/a.zip')).files, [{ name: 'klasör/dosya.txt', size: 7, locked: false }]);
  s.data = DATA; await assert.rejects(m.zipList(s.url + '/b.zip'), { code: 'ziplist' }); await m.close(); s.close();
});
test('sistem proxy ayarı uygulanır', async () => {
  const { parsePac } = require('../src/core/http'); assert.deepEqual(['SOCKS5 a:1; DIRECT', 'DIRECT', '', 'proxy b:2;HTTPS c:3 ; SOCKS d:4;;saçma e:5; PROXY'].map(parsePac), [['socks5://a:1', ''], [''], [], ['http://b:2', 'https://c:3', 'socks4://d:4']]);
  const px = await server({ route: (q, r) => { assert.equal(q.url, 'http://ornek.test/a.txt'); r.end('proxyden'); return true; } }), m = manager(); m.systemProxy = async () => 'PROXY ' + px.url.slice(7); m.proxyCache.clear();
  const it = await settle(m, m.add({ url: 'http://ornek.test/a.txt' })); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(fs.readFileSync(it.path, 'utf8'), 'proxyden'); await m.close(); px.close();
});
test('yanıt vermeyen proxy yerine listede sıradaki kullanılıyor; ona bir kez bakılıyor', async () => {
  const net = require('net'), { steady } = require('../src/core/util'), px = await server({ route: (q, r) => { r.end(q.url.startsWith('http') ? 'proxyden' : 'doğrudan'); return true; } }), at = px.url.slice(7), m = manager({ connections: 4 }); let list, dene = 0;
  const olu = net.createServer(); await new Promise((r) => olu.listen(0, '127.0.0.1', r)); const kapali = '127.0.0.1:' + olu.address().port; await new Promise((r) => olu.close(r)); // kimsenin dinlemediği kapı
  const asil = net.connect; net.connect = (o, ...a) => { if (o && String(o.port) === kapali.split(':')[1]) dene++; return asil(o, ...a); };
  try {
    m.systemProxy = async () => list; const indir = async (l, url) => { list = l; m.proxyCache.clear(); const it = await settle(m, m.add({ url })); assert.equal(it.status, 'completed', l + JSON.stringify(it.error)); return fs.readFileSync(it.path, 'utf8'); };
    assert.equal(await indir(`PROXY ${kapali}; DIRECT`, px.url + '/ev.txt'), 'doğrudan'); assert.equal(await indir(`PROXY ${kapali}; PROXY ${at}`, 'http://ornek.test/yedek.txt'), 'proxyden'); assert.equal(await indir(`PROXY ${at}; DIRECT`, 'http://ornek.test/is.txt'), 'proxyden'); assert.equal(dene, 2);
    // Ölü olduğu bilinen proxy'ye yeniden arkada bakılır; gelince de ona dönülür
    list = `PROXY ${kapali}; PROXY ${at}`; m.proxyCache.clear(); assert.equal(await m.proxyFor('http://a.test/'), 'http://' + at); assert.equal(dene, 3); const eski = () => { for (const e of m.proxyCache.values()) e.at -= 31000; };
    const don = net.createServer((k) => k.destroy()); await new Promise((r) => don.listen(Number(kapali.split(':')[1]), '127.0.0.1', r)); eski(); assert.equal(await m.proxyFor('http://a.test/'), 'http://' + at); await until(() => m.proxyCache.get('http://' + kapali).v === true); assert.equal(await m.proxyFor('http://a.test/'), 'http://' + kapali); assert.equal(dene, 4);
    // Çalışan proxy ortadan kalkınca indirme beklemeden doğrudan yola geçer
    await new Promise((r) => don.close(r)); list = `PROXY ${kapali}; DIRECT`; const at2 = steady() - 5000; m.proxyCache.set(px.url, { v: ['http://' + kapali, ''], at: at2 }); m.proxyCache.set('http://' + kapali, { v: true, at: at2 });
    const t0 = Date.now(), it = await settle(m, m.add({ url: px.url + '/kalkti.txt' })); assert.deepEqual([it.status, fs.readFileSync(it.path, 'utf8')], ['completed', 'doğrudan']); assert.ok(Date.now() - t0 < 3000, 'geçiş ' + (Date.now() - t0) + ' ms');
  } finally { net.connect = asil; await m.close(); px.close(); }
});
test('proxy sorunu sitenin sorunu gibi gösterilmiyor', async () => {
  const px = http.createServer((q, r) => { r.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="x"' }); r.end(); }).on('connect', (q, k) => k.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="x"\r\n\r\n')); await new Promise((r) => px.listen(0, '127.0.0.1', r));
  const m = manager({ proxyMode: 'manual', proxy: 'http://127.0.0.1:' + px.address().port, retries: 0 });
  try { for (const u of ['http://ornek.test/a.zip', 'https://ornek.test/a.zip']) { const it = await settle(m, m.add({ url: u })); assert.deepEqual([it.status, it.error.code], ['error', 'proxyAuth'], u); } } finally { await m.close(); px.closeAllConnections(); px.close(); }
  const { explain } = require('../src/core/media'), kod = (s) => explain('ERROR: [generic] film: Unable to download webpage: ' + s).code; // yt-dlp'nin gerçek çıktıları
  assert.equal(kod(`('Unable to connect to proxy', NewConnectionError("HTTPSConnection(host='127.0.0.1', port=9): Failed to establish a new connection: [Errno 111] Connection refused")) (caused by ProxyError(...))`), 'proxyDown');
  for (const x of ['[Errno 111] Connection refused', '[WinError 10061] No connection could be made']) assert.equal(kod(`SocksHTTPSConnection(host='ornek.test', port=443): Failed to establish a new connection: ${x} (caused by TransportError(...))`), 'proxyDown');
  assert.equal(kod(`HTTPSConnection(host='ornek.test', port=443): Failed to establish a new connection: [WinError 10013] An attempt was made to access a socket in a way forbidden by its access permissions`), 'blocked');
  assert.equal(kod(`HTTPSConnection(host='ornek.test', port=443): Failed to establish a new connection: [Errno 111] Connection refused`), 'network'); for (const x of ['HTTP Error 407: Proxy Authentication Required', "('Unable to connect to proxy', OSError('Tunnel connection failed: 407 Proxy Authentication Required'))"]) assert.equal(kod(x), 'proxyAuth');
});
test('güvenlik duvarının engellediği bağlantı dosya izni hatası sayılmıyor, izin verilince indirme sürüyor', async () => {
  const net = require('net'), { normalize } = require('../src/core/http-task'), hata = (ad, syscall) => Object.assign(new Error(`${syscall} ${ad} 1.2.3.4:443`), { code: ad, syscall }), dosya = Object.assign(new Error("EACCES: permission denied, open 'x'"), { code: 'EACCES', syscall: 'open' });
  assert.deepEqual([hata('EACCES', 'connect'), Object.assign(new AggregateError([hata('EACCES', 'connect'), hata('ENETUNREACH', 'connect')]), { code: 'EACCES' }), hata('EACCES', 'getaddrinfo'), hata('EACCES', 'send'), dosya].map((e) => normalize(e).code), ['blocked', 'blocked', 'blocked', 'blocked', 'disk']);
  const P = http.Agent.prototype, asil = P.createConnection, s = await server({}), m = manager({ retries: 0 }); let engel = true;
  P.createConnection = function (...a) { if (!engel) return asil.apply(this, a); const k = new net.Socket(); process.nextTick(() => k.destroy(hata('EACCES', 'connect'))); return k; };
  try { const it = m.items.get(m.add({ url: s.url + '/a.zip' })); await until(() => it.retryAt || ['error', 'completed'].includes(it.status)); assert.deepEqual([it.status, (it.error || {}).code], ['queued', 'blocked']); engel = false; it.retryAt = 0; m.pump(); await settle(m, it.id); assert.equal(it.status, 'completed'); } finally { P.createConnection = asil; await m.close(); s.close(); }
});
test('yt-dlp geçici klasöre açılamıyor ya da FFmpeg’i başlatamıyor: dolu disk ve engel ayrı ayrı söyleniyor', () => {
  const { explain } = require('../src/core/media'), asil = fs.statfsSync, pyi = '[PYI-18667:ERROR] Failed to extract cryptography/hazmat/bindings/_rust.abi3.so: decompression resulted in return code -1!\n[PYI-18667:ERROR] Failed to extract entry: cryptography/hazmat/bindings/_rust.abi3.so.'; // gerçek çıktı
  try { for (const [bos, ne] of [[5e6, 'tempfull'], [5e10, 'toolrun']]) { fs.statfsSync = () => ({ bavail: bos / 4096, bsize: 4096 }); assert.equal(explain(pyi).code, ne); } } finally { fs.statfsSync = asil; }
  for (const x of ['Postprocessing: ffprobe and ffmpeg not found. Please install or provide the path using --ffmpeg-location', 'You have requested downloading the video partially, but ffmpeg is not installed. Aborting', 'm3u8 download detected but ffmpeg could not be found. Please install', '[WinError 225] Operation did not complete successfully because the file contains a virus or potentially unwanted software']) assert.equal(explain('ERROR: ' + x).code, 'toolrun', x);
});
test('başlatılamayan video aracı: silinmiş, bozulmuş ya da yasaklanmış; neden doğru, geride zamanlayıcı ve klasör kalmıyor', async () => {
  const m = manager(), WIN = process.platform === 'win32', dir = path.join(m.root, 'arac'), exe = path.join(dir, 'yt-dlp' + (WIN ? '.exe' : '')), url = 'http://127.0.0.1:9/izle'; fs.mkdirSync(dir); m.tools.ensure = async () => {}; Object.assign(m.tools, { ytdlp: exe, ffmpeg: exe, ffprobe: exe, base: 'http://127.0.0.1:9/' }); // denetimle başlatma arasında silinmiş olabilir; yenisi de inemiyor
  const dene = async (ne) => { await assert.rejects(m.inspectMedia({ url, headers: {} }), { code: 'toolrun' }, ne); const it = m.items.get(m.add({ url, kind: 'media' })); await until(() => it.status === 'error'); assert.equal(it.error.code, 'toolrun', ne); await m.remove([it.id]); };
  try {
    await dene('silinmiş'); if (WIN) fs.writeFileSync(exe, 'x'); else fs.symlinkSync(exe, exe); await dene('bozulmuş'); /* spawn olay vermez, kendisi fırlatır */ const sayac = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length, once = sayac(); for (let i = 0; i < 6; i++) await dene('bozulmuş'); assert.ok(sayac() < once + 4, `${once} → ${sayac()} zamanlayıcı`);
    if (WIN) require('child_process').execFileSync('icacls', [exe, '/deny', '*S-1-1-0:(X)']); else { fs.rmSync(exe); fs.writeFileSync(exe, 'x', { mode: 0o644 }); } await dene('yasak'); await until(() => !fs.readdirSync(os.tmpdir()).some((f) => f.startsWith(`lu-yt-${process.pid}-`)));
  } finally { await m.close(); }
});
test('telefon sunucusu: anahtar, ağ ve ad denetimi', async () => {
  const { Phone, lanAddresses, isPrivate } = require('../src/core/phone'); const got = [];
  assert.ok(isPrivate('::ffff:192.168.1.5') && isPrivate('172.20.1.1') && !isPrivate('172.32.0.1') && !isPrivate('8.8.8.8') && !isPrivate('192.168.1.5.kotu.com'));
  assert.deepEqual(lanAddresses({ 'vEthernet (WSL)': [{ family: 'IPv4', address: '172.20.0.1' }], 'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.5' }, { family: 'IPv6', address: 'fe80::1' }], x: [{ family: 'IPv4', address: '85.1.1.1' }] }), ['192.168.1.5', '172.20.0.1']);
  const p = new Phone({ token: 'dogru', lang: () => 'tr', onLinks: (t, q) => { got.push([t, q]); return { added: 1 }; }, status: () => [] }); await p.listen(0, '127.0.0.1');
  const call = (path, headers = {}, method = 'POST') => new Promise((r) => { const q = http.request({ port: p.port, host: '127.0.0.1', path, method, headers }, (s) => { let b = ''; s.on('data', (d) => { b += d; }); s.on('end', () => r([s.statusCode, b])); }); q.end(method === 'POST' ? '{"text":"https://a.com/b.zip","quality":"720"}' : undefined); });
  const [c, html] = await call('/', {}, 'GET'); assert.equal(c, 200); assert.ok(!html.includes('dogru')); assert.equal((await call('/', { host: 'kotu.com' }, 'GET'))[0], 403);
  assert.equal((await call('/gonder'))[0], 401); assert.equal((await call('/durum', { 'x-lu-token': 'x' }))[0], 401); assert.equal(got.length, 0); assert.equal((await call('/gonder', { 'x-lu-token': 'dogru' }))[0], 200); assert.deepEqual(got, [['https://a.com/b.zip', '720']]); assert.ok(html.includes('length>999900')); p.close();
});
test('güvenlik duvarı: telefona kapalı ağ kartları Windows kurallarından bulunuyor', () => {
  const { walled } = require('../src/core/phone'), exe = 'C:\\Users\\Çağrı İnce\\AppData\\Local\\Programs\\Lu Downloader\\Lu Downloader.exe', app = 'C:\\users\\çağrı i\u0307nce\\appdata\\local\\programs\\lu downloader\\lu downloader.exe';
  const wifi = 'ag|Public|True|Wi-Fi', kural = (a, p, x = {}) => ['v2.33', `Action=${a}`, `Active=${x.on || 'TRUE'}`, `Dir=${x.dir || 'In'}`, ...(x.pr === null ? [] : [`Protocol=${x.pr || 6}`]), ...p.map((y) => `Profile=${y}`), `App=${x.app || app}`, 'Name=lu downloader.exe', 'Defer=User', ''].join('|');
  const bak = (...l) => walled(l.join('\r\n') + '\r\n', exe), kart = (...l) => bak(...l).cards;
  assert.deepEqual(bak(wifi, kural('Block', ['Public']), kural('Block', ['Public'], { pr: 17 })), { cards: ['Wi-Fi'], rule: { name: 'lu downloader.exe', app } }); // soru yanıtlanmadı ya da "İptal" dendi
  assert.deepEqual(bak(wifi, kural('Allow', ['Public']), kural('Allow', ['Private'])), { cards: [], rule: null });
  assert.deepEqual(kart(wifi, kural('Allow', ['Private'])), ['Wi-Fi']); // ağ "Genel", yalnız özel ağa izin verilmiş
  assert.deepEqual(kart(wifi, kural('Allow', [], { pr: null })), []); assert.deepEqual(kart(wifi, kural('Allow', []), kural('Block', ['Public'])), ['Wi-Fi']); // engel, izinden üstündür
  assert.deepEqual(kart('ag|Public|False|Wi-Fi', kural('Block', ['Public'])), []); assert.deepEqual(kart(wifi), []); assert.deepEqual(kart(''), []); // duvar kapalı; kural yok
  assert.deepEqual(kart(wifi, kural('Block', ['Public'], { on: 'FALSE' }), kural('Block', ['Public'], { dir: 'Out' }), kural('Block', ['Public'], { pr: 17 }), kural('Block', ['Public'], { app: 'C:\\baska\\Lu Downloader.exe' })), []);
  assert.deepEqual(kart('ag|Private|True|Wi-Fi', 'ag|Public|True|vEthernet (a|b)', kural('Allow', ['Private']), kural('Block', ['Public'])), ['vEthernet (a|b)']);
});

test('eklenti: site listesi uygulamayla aynı, her yazının İngilizcesi var', () => {
  const dir = path.join(__dirname, '../extension'), read = (f) => fs.readFileSync(path.join(dir, f), 'utf8'), all = ['background.js', 'content.js', 'popup.js', 'popup.html'].map(read).join('\n');
  assert.ok(all.includes(`const KNOWN = ${require('../src/core/links').MEDIA_HOSTS};`));
  const ctx = require('vm').createContext({ navigator: { language: 'tr' }, chrome: { storage: { local: { get: () => Promise.resolve({}) } } } }); require('vm').runInContext(read('dil.js'), ctx);
  const words = new Set(ctx.LuDil.words), used = new Set(); for (const m of all.matchAll(/\b(?:T|say)\('([^']+)'\)|data-t>([^<]+)<|\? '([^']{6,})' :|: '([A-ZÇĞİÖŞÜ][^']{5,})'/g)) used.add(m[1] || m[2] || m[3] || m[4]);
  assert.deepEqual([...used].filter((x) => /[ıİğĞüÜşŞöÖçÇ ]/.test(x) && !words.has(x) && !/[{}=;]|^Content|^Mozilla/.test(x)), []);
});
