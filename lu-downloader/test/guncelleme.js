'use strict';
// Gerçek kurulumla güncelleme (Windows): node test/guncelleme.js ESKI_KURULUM.exe YENI_KLASOR YENI_SURUM
// Önce GitHub'da yayınlanmış sürüme, oradan yereldeki yeni sürüme geçer: kullanıcının yaşayacağı yol. Depo gizliyse GH_TOKEN gerekir.
// Sonra güncelleme hazırken uygulamadan çıkılır: kendiliğinden kurulmalı; kapanırken yeniden açılmak istenmişse kurulumdan sonra açılmalı.
const { _electron } = require('playwright'); const { spawnSync, execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path'); const os = require('os'); const http = require('http'); const assert = require('assert');
const [setup, dir, want] = process.argv.slice(2), home = path.join(os.tmpdir(), 'lu-kurulum'), exe = path.join(home, 'Lu Downloader.exe'), data = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-veri-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı: ' + f); await sleep(500); } };
const version = () => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`]).toString().trim().split('.').slice(0, 3).join('.'); } catch { return ''; } };
const running = () => /Lu Downloader/.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq Lu Downloader.exe']).toString()), kill = async () => { spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); await until(() => !running(), 20000); };
const older = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
const install = () => { assert.equal(spawnSync(path.resolve(setup), ['/S', '/D=' + home], { windowsVerbatimArguments: true }).status, 0); console.log('kurulu sürüm', version()); };

/** Uygulamayı açar, güncellemeyi başlatır, kurulup kendiliğinden yeniden açılmasını bekler. */
async function update(env, start, expected) {
  const from = version(), app = await _electron.launch({ executablePath: exe, env: { ...process.env, GH_TOKEN: '', LU_DATA: data, LU_DOWNLOADS: data, ...env } }), w = await app.firstWindow(); await w.waitForSelector('.rail');
  const call = (...a) => w.evaluate((x) => lu.call(...x), a), state = async () => (await call('snapshot')).meta.update; await start(call, state);
  const u = await until(async () => { const x = await state(); if (x.status === 'error' || x.status === 'none') throw new Error(JSON.stringify(x)); return x.status === 'ready' && x; }, 180000);
  if (expected) assert.equal(u.version, expected); assert.ok(older(from, u.version), `${from} -> ${u.version}`); const items = (await call('snapshot')).items.length; console.log(`✓ ${u.version} indi ve doğrulandı`);
  await w.click('.toast button:has-text("kur"), .toast button:has-text("install")', { timeout: 5000 }).catch(() => call('installUpdate')).catch(() => {});
  await until(() => version() === u.version, 120000); console.log(`✓ ${from} sürümü ${version()} oldu`);
  await until(running, 60000); console.log('✓ kendiliğinden yeniden açıldı'); await sleep(3000); await kill(); return { version: u.version, items };
}
const fresh = async () => { spawnSync(path.join(home, 'Uninstall Lu Downloader.exe'), ['/S']); await until(() => !fs.existsSync(exe), 60000); await sleep(3000); install(); };
const open = async (env) => { const app = await _electron.launch({ executablePath: exe, env: { ...process.env, LU_DATA: data, LU_DOWNLOADS: data, ...env } }), w = await app.firstWindow(); await w.waitForSelector('.rail'); return { app, w, call: (...a) => w.evaluate((x) => lu.call(...x), a) }; };
async function leave(env, again) {
  await fresh(); const { app, call } = await open(env); await call('checkUpdate'); await until(async () => (await call('snapshot')).meta.update.status === 'ready', 180000);
  if (again) await app.evaluate(({ app: a }) => { const { Manager } = process.mainModule.require(a.getAppPath() + '/src/core/manager'), asil = Manager.prototype.close; Manager.prototype.close = async function () { await new Promise((r) => setTimeout(r, 4000)); return asil.call(this); }; });
  await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 50); }); if (again) { await sleep(500); assert.equal(spawnSync(exe, [again], { env: { ...process.env, LU_DATA: data }, timeout: 20000 }).status, 0); }
  await until(() => version() === want, 120000);
  if (!again) { await sleep(6000); assert.equal(running(), false, 'çıkılan uygulama kendiliğinden açıldı'); return console.log('✓ güncelleme hazırken çıkınca sessizce kuruldu, uygulama açılmadı'); }
  await until(running, 60000); await sleep(3000); await kill(); const b = await open({}); await b.w.waitForSelector(`.modal:has-text("${path.basename(again)}")`, { timeout: 20000 }); console.log('✓ kapanırken yeniden açılmak istenince önce güncelleme kuruldu, sonra açıldı; verilen bağlantı ekranda'); await kill();
}
(async () => {
  install(); assert.ok(version() && !version().startsWith(want));
  if (process.env.GH_TOKEN) {
    await update({}, async (call, state) => {
      await call('add', { url: 'http://127.0.0.1:9/kalan.zip', paused: true });
      await call('checkUpdate'); const u = await state(); if (u.status !== 'error') return console.log('✓ yeni sürüm GitHub\'dan anahtarsız bulundu');
      assert.equal(u.code, 'updateNone'); console.log('depo gizli, anahtarla sürüyor');
      await call('setUpdateKey', 'ghp_' + 'x'.repeat(36)); const e = await until(async () => { const x = await state(); return x.status === 'error' && x; }, 60000); assert.equal(e.code, 'updateAuth'); console.log('✓ geçersiz GitHub anahtarı anlaşılır hata veriyor');
      await call('setUpdateKey', process.env.GH_TOKEN);
    });
  }
  if (!older(version(), want)) await fresh();
  const srv = http.createServer((q, r) => {
    const f = path.join(dir, path.basename(decodeURIComponent(q.url.split('?')[0]))); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r);
  }).listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const env = { LU_UPDATE_URL: `http://127.0.0.1:${srv.address().port}/` }, r = await update(env, (call) => call('checkUpdate'), want);
  if (process.env.GH_TOKEN) assert.equal(r.items, 1, 'liste güncellemede kaybolmuş');
  await leave(env); await leave(env, 'https://ornek.test/geri.zip'); process.exit(0);
})().catch((e) => { console.error(e); spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); process.exit(1); });
