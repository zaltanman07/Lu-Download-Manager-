'use strict';
// Windows bildirimleri: çıkıyor mu, Başlat menüsünde ve kayıt defterinde ne bırakıyor? node test/bildirim.js PAKETLENMIS.exe KURULUM.exe TASINABILIR.exe
const { spawn, spawnSync } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 60000) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı: ' + f); await sleep(200); } };
const ps = (s) => { const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false;' + s], { encoding: 'utf8' }); return (r.stdout + (r.stderr ? ' HATA ' + r.stderr.slice(0, 300) : '')).trim(); };
const iz = () => ({
  kisayol: ps(`$w=New-Object -ComObject WScript.Shell; $s=New-Object -ComObject Shell.Application; Get-ChildItem "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs","$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs" -Recurse -Filter *.lnk | ? { $_.Name -match 'Lu ' } | % { $i=$s.NameSpace($_.DirectoryName).ParseName($_.Name); $_.FullName + ' -> ' + $w.CreateShortcut($_.FullName).TargetPath + ' | ' + $i.ExtendedProperty('System.AppUserModel.ID') + ' | ' + $i.ExtendedProperty('System.AppUserModel.ToastActivatorCLSID') }`),
  clsid: ps(`Get-ChildItem HKCU:\\Software\\Classes\\CLSID -ErrorAction SilentlyContinue | % { $v=(Get-ItemProperty "$($_.PSPath)\\LocalServer32" -ErrorAction SilentlyContinue).'(default)'; if ($v -match 'Lu') { $_.PSChildName + ' ' + $v } }`),
  kimlik: ps('Get-ChildItem HKCU:\\Software\\Classes\\AppUserModelId,HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings -ErrorAction SilentlyContinue | % { $_.PSChildName }'),
});
async function main(node, code) {
  const [t] = await until(async () => (await fetch(`http://127.0.0.1:${node}/json/list`)).json()), s = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { s.onopen = r; s.onerror = j; });
  try { return await new Promise((r) => { s.onmessage = (m) => { const v = JSON.parse(m.data).result; r(v.exceptionDetails ? JSON.stringify(v.exceptionDetails).slice(0, 400) : v.result.value); }; s.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true } })); }); } finally { s.close(); }
}
async function dene(ad, exe, env = {}) {
  for (const k of [1, 2]) {
    const node = 18300 + Math.floor(Math.random() * 500), p = spawn(exe, ['--inspect=' + node], { env: { ...process.env, ...env }, stdio: 'ignore' });
    await until(() => main(node, "!!require('electron').BrowserWindow.getAllWindows()[0]"), 90000); await sleep(3000);
    const r = await main(node, "{ const { Notification, app } = require('electron'); new Promise((r) => { const n = globalThis.dn = new Notification({ title: 'Deneme', body: 'ğüşİı' }), o = [Notification.isSupported(), app.toastActivatorCLSID]; for (const e of ['show', 'failed', 'close', 'click']) n.on(e, (_, x) => o.push(e + (typeof x === 'string' ? ': ' + x : ''))); n.show(); setTimeout(() => r(o.join(' | ')), 7000); }) }");
    console.log(`== ${ad} ${k}. açılış:`, r); console.log(JSON.stringify(iz(), null, 1).replace(/\\r\\n/g, '\n        '));
    await main(node, "require('electron').app.quit(); 0"); await until(() => p.exitCode !== null || p.signalCode, 60000); await sleep(1500);
  }
}
(async () => {
  const [acik, kur, tas] = process.argv.slice(2).map((f) => path.resolve(f)); console.log('başta', JSON.stringify(iz()));
  await dene('paket', acik, { LU_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'lu-bil-')) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-bil-')), t = path.join(dir, 'Lu.exe'); fs.copyFileSync(tas, t); await dene('taşınabilir', t); console.log('taşınabilir kapandıktan sonra', JSON.stringify(iz(), null, 1));
  spawnSync(kur, ['/S']); const yer = path.join(process.env.LOCALAPPDATA, 'Programs', 'lu-downloader', 'Lu Downloader.exe'); console.log('kurulu', fs.existsSync(yer), JSON.stringify(iz(), null, 1)); await dene('kurulu', yer, { LU_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'lu-bil-')) });
  const u = path.join(path.dirname(yer), 'Uninstall Lu Downloader.exe'); spawnSync(u, ['/S']); await sleep(8000); console.log('kaldırıldıktan sonra', fs.existsSync(yer), JSON.stringify(iz(), null, 1)); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
