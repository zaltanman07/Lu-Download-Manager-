'use strict';
// Windows oturumu açılınca başlama: node acilis.js KURULUM.exe ÇIKTI
const { _electron } = require('playwright'), { spawnSync, spawn } = require('child_process'), fs = require('fs'), path = require('path'), assert = require('assert');
const [setup, out] = process.argv.slice(2).map((x) => path.resolve(x)); fs.mkdirSync(out, { recursive: true });
const home = path.join(process.env.LOCALAPPDATA, 'Programs', 'Lu Downloader'), exe = path.join(home, 'Lu Downloader.exe'), RUN = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 60000) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() - t > ms) return null; await sleep(500); } };
const ps = (s) => { const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from('$ProgressPreference="SilentlyContinue";[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false;' + s, 'utf16le').toString('base64')], { encoding: 'utf8' }); return (r.stdout + (r.stderr ? '\nHATA ' + r.stderr.slice(0, 400) : '')).trim(); };
const shot = (n) => console.log('görüntü', n, ps(`Add-Type -A System.Windows.Forms,System.Drawing; $s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.join(out, n + '.png')}')`));
const run = () => ps(`(Get-Item '${RUN}\\Run').GetValue('com.lu.downloader')`), onay = () => ps(`$v=(Get-Item '${RUN}\\Explorer\\StartupApproved\\Run' -EA 0); if($v){ ($v.GetValue('com.lu.downloader') | % { $_.ToString('x2') }) -join ' ' }`);
const procs = () => ps(`Get-CimInstance Win32_Process -Filter "Name='Lu Downloader.exe'" | % { "$($_.ProcessId) <- $($_.ParentProcessId) | $($_.CommandLine.Substring(0,[Math]::Min(160,$_.CommandLine.Length)))" }; 'pencere: ' + (Get-Process 'Lu Downloader' -EA 0 | ? { $_.MainWindowHandle -ne 0 } | Measure-Object).Count`);
const running = () => /Lu Downloader\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq Lu Downloader.exe'], { encoding: 'utf8' }).stdout), kill = async () => { spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); await until(() => !running(), 20000); };
/** Saatin yanındaki simgelerin adları; gizli olanlar için ok düğmesine basılır. */
const simge = (n) => { console.log('simgeler:', ps(`Add-Type -A UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement]; $T=[Windows.Automation.TreeScope]; $B=New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::Button);
$g=$A::RootElement.FindFirst($T::Children,(New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty,'Shell_TrayWnd'))); $h=@($g.FindAll($T::Descendants,$B)); 'çubuk: ' + (($h | % { $_.Current.Name -replace '\\s+',' ' }) -join ' | ');
$o=$h | ? { $_.Current.Name -match 'Hidden Icons' } | Select -First 1; if($o){ try { $o.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle() } catch { $o.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }; Start-Sleep 2;
foreach($w in $A::RootElement.FindAll($T::Children,[Windows.Automation.Condition]::TrueCondition)){ if($w.Current.ClassName -match 'Overflow'){ 'gizli: ' + ((@($w.FindAll($T::Descendants,$B)) | % { $_.Current.Name -replace '\\s+',' ' }) -join ' | ') } } }`)); shot(n); };
/** Oturum yeni açılmış gibi: Explorer başlangıç programlarını bu oturumda çalıştırdığını unutur ve yeniden başlar. */
const giris = async () => {
  console.log(ps(`$s=(Get-Process -Id $PID).SessionId; $k="HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SessionInfo\\$s"; "oturum $s, kayıt: " + ((Get-ChildItem $k -EA 0 | % { $_.PSChildName }) -join ','); Get-ChildItem $k -EA 0 | ? { $_.PSChildName -like '*HasBeenRun' } | Remove-Item -Recurse -Force -EA 0; Stop-Process -Name explorer -Force; Start-Sleep 4; if(-not (Get-Process explorer -EA 0)){ 'elle başlatıldı'; Start-Process explorer }`));
};
(async () => {
  const r = spawnSync(setup, ['/S']); console.log('kurulum', r.status, fs.existsSync(exe)); console.log(ps("Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | ? { $_.DisplayName -like 'Lu Down*' } | Select DisplayName,DisplayVersion,Publisher,DisplayIcon,EstimatedSize,UninstallString,QuietUninstallString,HelpLink,URLInfoAbout | Format-List | Out-String -Width 300")); let bad = 0; const eq = (ad, a, b) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) bad++; console.log(ok ? '✓' : '✗', ad, ok ? '' : JSON.stringify(a)); };
  for (const [ad, yol] of [['uygulamanın yazdığı', null], ['tırnaklı', `"${exe}"`]]) {
    console.log('=====', ad); const app = await _electron.launch({ executablePath: exe }), w = await app.firstWindow(); await w.waitForSelector('.rail');
    if (!yol) await w.evaluate(() => lu.call('setSettings', { startWithSystem: true })); else await app.evaluate(({ app: a }, p) => a.setLoginItemSettings({ openAtLogin: true, path: p, args: ['--hidden'] }), yol);
    await sleep(1500); console.log('Run     :', run()); console.log('onay    :', onay()); console.log('Electron:', JSON.stringify(await app.evaluate(({ app: a }, p) => a.getLoginItemSettings({ path: p, args: ['--hidden'] }), yol || exe)));
    spawn('taskmgr', ['/0', '/startup'], { stdio: 'ignore' }); await sleep(6000); shot((yol ? '2' : '1') + '-gorev-yoneticisi'); spawnSync('taskkill', ['/F', '/IM', 'taskmgr.exe']);
    ps("Start-Process 'ms-settings:startupapps'"); await sleep(9000); shot((yol ? '2' : '1') + '-ayarlar'); spawnSync('taskkill', ['/F', '/IM', 'SystemSettings.exe']);
    if (!yol) { await w.evaluate(() => lu.call('setSettings', { closeToTray: true })); simge('1-simge-once'); ps('Stop-Process -Name explorer -Force'); await sleep(9000); simge('1-simge-sonra'); } // Explorer çökünce simge geri gelmeli
    await app.evaluate(({ app: a }) => a.quit()).catch(() => {}); await until(() => !running(), 20000); if (running()) await kill();
    await giris(); const t = Date.now(), geldi = await until(running, 150000); console.log('oturum açılışında başladı mı:', !!geldi, ((Date.now() - t) / 1000).toFixed(0) + ' sn'); eq(ad + ': oturum açılınca başlıyor', !!geldi, true);
    if (geldi) { await sleep(8000); const p = procs(); console.log(p); eq(ad + ': penceresi görünmüyor', /pencere: 0/.test(p), true); simge((yol ? '2' : '1') + '-simge-giris'); spawn(exe, [], { stdio: 'ignore' }); await sleep(5000); eq(ad + ': kısayola tıklanınca pencere geliyor', /pencere: 1/.test(procs()), true); shot((yol ? '2' : '1') + '-pencere'); }
    await kill();
  }
  console.log(bad ? `${bad} sorun` : 'sorun yok'); process.exit(bad ? 1 : 0);
})();
