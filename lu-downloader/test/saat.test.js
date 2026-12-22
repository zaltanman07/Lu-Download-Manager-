'use strict';
// Bilgisayarın saati indirme sürerken 3 saat geri alınır: Windows saati internetten düzeltince ya da iki sistemli bilgisayarda olur.
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const crypto = require('crypto');
const { sha, server, manager, until, settle } = require('./helpers');
const gercek = Date.now.bind(Date); let kay = 0; Date.now = () => gercek() + kay;
const veri = crypto.randomBytes(8e6), geriAl = () => { kay -= 3 * 36e5; };

test('saat geri alınınca hız sınırlı indirme donmuyor, susan bağlantı ve yeniden deneme zamanı atlanmıyor', async () => {
  const t0 = gercek(), m = [], dene = async (ayar, kur, sinir) => {
    const d = {}, s = await server({ data: veri, delay: 20, route: (q, r) => (d.route ? d.route(q, r) : false) }), x = manager({ connections: 4, retries: 2, ...ayar }); kur(d, s); const it = x.items.get(x.add({ url: s.url + '/a.zip' })); m.push([x, s, it, sinir]); return it;
  };
  await dene({ limitOn: true, limitKB: 1024 }, (d, s) => { s.delay = 0; }, 14);
  let sus = false; await dene({}, (d) => { d.route = (q, r) => { if (sus) return false; const [, a, e] = /bytes=(\d+)-(\d*)/.exec(q.headers.range), son = e ? +e : veri.length - 1; r.writeHead(206, { ETag: '"v1"', 'Content-Length': son - a + 1, 'Content-Range': `bytes ${a}-${son}/${veri.length}` }); r.write(veri.subarray(+a, +a + 3e5)); return true; }; }, 30); // başlar, sonra kapatmadan susar
  let olu = true; const it3 = await dene({ retries: 0 }, (d) => { d.route = (q, r) => { if (!olu) return false; r.destroy(); return true; }; }, 25);
  await until(() => m[0][2].downloaded > 5e5 && m[1][2].downloaded > 5e5 && it3.retryAt); geriAl(); sus = true; olu = false;
  await Promise.all(m.map(async ([x, s, it, sinir]) => { await until(() => it.status === 'completed', sinir * 1000); assert.equal(sha(fs.readFileSync(it.path)), sha(veri)); await x.close(); s.close(); }));
  assert.ok(gercek() - t0 < 30000);
});
test('saat ileriyken yazılan tarihler gelecekte kalınca kota, eşitleme ve tarama takılmıyor', async () => {
  const s = await server({ data: veri }), m = manager({ quota: { on: true, mb: 1, hours: 24 } }); m.quotaUse = { start: Date.now() + 9e7, bytes: 5e6 }; assert.equal(m.quotaUntil, 0); m.countQuota(10); assert.ok(m.quotaUse.start <= Date.now() && m.quotaUse.bytes === 10);
  m.setSettings({ quota: { on: false } }); const id = m.add({ url: s.url + '/a.zip' }), it = await settle(m, id); m.update(id, { syncHours: 1 }); const h = s.hits; await m.checkSync(); assert.equal(s.hits, h); it.syncAt = Date.now() + 9e9; await m.checkSync(); assert.equal(s.hits, h + 1); assert.ok(it.syncAt <= Date.now());
  m.saveProject({ url: s.url + '/a.html', every: 1 }); m.projects[0].last = Date.now() + 9e9; await m.checkSync(); assert.ok(m.projects[0].last <= Date.now());
  const host = new URL(s.url).host; m.hostConns[host] = { n: 1, cap: 1, at: Date.now() + 9e9 }; assert.equal(m.ctx(it).learned(it), null); await m.close(); s.close();
});
