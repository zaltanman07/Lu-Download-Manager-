'use strict';
// Birden çok adresi olan siteye bağlanma: çalışmayan IPv6, yavaş kurulan bağlantı.
const test = require('node:test'), assert = require('assert'), dns = require('dns'), os = require('os'), net = require('net'), { fork } = require('child_process');
if (process.argv[2] === 'yavas') { // bağlantı kuyruğu dolu sunucu: üçüncü istemcinin ilk isteği yanıtsız kalır, bir saniye sonra yineleyince bağlanır
  const s = require('http').createServer((q, r) => r.end('selam')).listen(0, '127.0.0.1', 1, () => process.send(s.address().port)); process.on('message', () => { process.send('dolu'); setTimeout(() => {}, 0); });
  const kilit = new Int32Array(new SharedArrayBuffer(4)); process.once('message', () => setImmediate(() => Atomics.wait(kilit, 0, 0, 500))); return;
}
const { server } = require('./helpers'), V4 = '127.0.0.1', V6 = '2001:db8::1', asil = [dns.lookup, os.networkInterfaces];
test.afterEach(() => { [dns.lookup, os.networkInterfaces] = asil; });
/** Her denemede baştan yüklenen modül: önceki denemeden öğrendiği kalmasın. adresler: sitenin adresleri; ipv6: bilgisayarın IPv6 adresi. */
function kur(adresler, ipv6) {
  dns.lookup = (h, o, cb) => setImmediate(() => cb(null, adresler.map((a) => ({ address: a, family: net.isIP(a) })))); os.networkInterfaces = () => ({ lo: [{ address: '::1', internal: true }], eth: [{ address: '192.168.1.5' }, { address: 'fe80::1' }, ...(ipv6 ? [{ address: ipv6 }] : [])] });
  delete require.cache[require.resolve('../src/core/http')]; const { request } = require('../src/core/http');
  return async (site, port) => { const { res } = await request(`http://${site}:${port}/a.zip`, {}); const l = res.socket.autoSelectFamilyAttemptedAddresses || []; res.destroy(); return l.map((a) => a.slice(0, a.lastIndexOf(':'))); };
}
test('İnternet\'e açık IPv6\'sı olmayan bilgisayar sitenin IPv6 adresini denemez', async (t) => {
  const s = await server(); t.after(() => s.close()); const port = new URL(s.url).port;
  for (const kendi of ['', 'fd12:3456::9', '2001:0:53aa:64c::1', '2002:c000:204::1']) for (const l of [[V6, V4], [V4, V6]]) assert.deepEqual(await kur(l, kendi)('a.test', port), [], `${kendi} ${l}`);
  assert.deepEqual(await kur([V4, '127.0.0.2'], '')('a.test', port), [V4]); // iki IPv4 adresi: sıra ve yedek duruyor
});
test('IPv6\'ya ulaşılamayınca IPv4\'e geçer, sonraki siteye IPv4\'ten başlar', async (t) => {
  const s = await server(); t.after(() => s.close()); const port = new URL(s.url).port, bak = kur([V6, V4], '2a02:ff0::5');
  assert.deepEqual(await bak('a.test', port), [V6, V4]); assert.deepEqual(await bak('b.test', port), [V4]); assert.deepEqual(await bak('a.test', port), [V4]);
});
test('bağlantısı bir saniyeden geç kurulan site "ulaşılamadı" sayılmaz', { skip: process.platform !== 'linux' }, async (t) => {
  for (const kendi of ['', '2a02:ff0::5']) {
    const p = fork(__filename, ['yavas']); t.after(() => p.kill()); const port = await new Promise((r) => p.once('message', r)); p.send('dur'); await new Promise((r) => p.once('message', r));
    const dolgu = await Promise.all([1, 2].map(() => new Promise((r) => { const c = net.connect(port, V4, () => r(c)); }))); const t0 = performance.now();
    await kur([V4, V6], kendi)('yavas.test', port); const ms = performance.now() - t0; assert.ok(ms > 900 && ms < 2400, `${ms} ms: yavaş bağlantı canlandırılamadı`); for (const c of dolgu) c.destroy(); p.kill();
  }
});
