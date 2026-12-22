'use strict';
// Gerçek kurulumla güncelleme sınaması (Windows): node test/guncelleme.js ESKI_KURULUM.exe YENI_KLASOR YENI_SURUM
const { _electron } = require('playwright');
const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs'); const path = require('path'); const os = require('os'); const http = require('http'); const assert = require('assert');
(async () => {
  const [setup, dir, want] = process.argv.slice(2);
  const home = path.join(os.tmpdir(), 'lu-kurulum'); const exe = path.join(home, 'Lu Downloader.exe');
  assert.equal(spawnSync(path.resolve(setup), ['/S', '/D=' + home], { windowsVerbatimArguments: true }).status, 0);
  const version = () => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`]).toString().trim(); } catch { return ''; } };
  const before = version(); console.log('kurulu sürüm', before); assert.ok(before && !before.startsWith(want));
  const srv = http.createServer((q, r) => {
    const f = path.join(dir, path.basename(decodeURIComponent(q.url.split('?')[0])));
    if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-veri-'));
  const app = await _electron.launch({ executablePath: exe, env: { ...process.env, LU_DATA: data, LU_DOWNLOADS: data, LU_UPDATE_URL: `http://127.0.0.1:${srv.address().port}/` } });
  const w = await app.firstWindow(); await w.waitForSelector('.rail');
  await w.evaluate(() => lu.call('checkUpdate'));
  const until = async (f, ms) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı'); await new Promise((r) => setTimeout(r, 500)); } };
  const u = await until(async () => { const x = (await w.evaluate(() => lu.call('snapshot'))).meta.update; if (x.status === 'error') throw new Error(JSON.stringify(x)); return x.status === 'ready' && x; }, 120000);
  assert.equal(u.version, want); console.log('✓ yeni sürüm indi ve doğrulandı');
  await w.click('.toast button:has-text("kur"), .toast button:has-text("install")').catch(() => {});
  await until(() => version().startsWith(want), 120000); console.log('✓ kurulu sürüm artık', version());
  // Kurulum uygulamayı kendisi yeniden açar
  await until(() => /Lu Downloader/.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq Lu Downloader.exe']).toString()), 60000); console.log('✓ yeniden açıldı');
  spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
