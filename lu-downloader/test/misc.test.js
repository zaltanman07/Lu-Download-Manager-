'use strict';
const test = require('node:test'); const assert = require('node:assert'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { extractLinks, expandPattern, kindOf } = require('../src/core/links'); const { sanitizeName } = require('../src/core/util');
const { categorize, DEFAULT_CATEGORIES } = require('../src/core/categories'); const { parsePage } = require('../src/core/grabber'); const { Bridge } = require('../src/core/bridge');
const { manager, server, until, sha, settle, DATA } = require('./helpers');

test('panodan bağlantı çıkarma', () => {
  assert.deepEqual(extractLinks('bak (https://a.com/x_(1).zip), https://a.com/x_(1).zip ve ftp://b.com/c.iso. son magnet:?xt=urn:btih:abc&dn=x', '<a href="https://c.com/d.pdf?a=1&amp;b=2">d</a>'),
    ['https://a.com/x_(1).zip', 'ftp://b.com/c.iso', 'magnet:?xt=urn:btih:abc&dn=x', 'https://c.com/d.pdf?a=1&b=2']);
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
test('torrent iki istemci arasında iner', { timeout: 40000 }, async () => {
  const WebTorrent = require('webtorrent'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-')); fs.writeFileSync(path.join(dir, 'veri.bin'), DATA);
  const seed = new WebTorrent({ dht: false, tracker: false, lsd: false }); const t = await new Promise((r) => seed.seed(path.join(dir, 'veri.bin'), { announce: [] }, r));
  const s = await server({ route: (q, r) => { r.end(t.torrentFile); return true; } }); const m = manager();
  const id = m.add({ url: s.url + '/v.torrent' }); assert.equal(m.items.get(id).category, 'torrents');
  await until(() => m.torrentClient && m.torrentClient.torrents[0] && m.torrentClient.torrents[0].infoHash); m.torrentClient.torrents[0].addPeer('127.0.0.1:' + seed.torrentPort);
  const it = await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(sha(fs.readFileSync(it.path)), sha(DATA)); await m.close(); s.close(); seed.destroy();
});
