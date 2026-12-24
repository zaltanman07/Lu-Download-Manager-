'use strict';
// "Windows'la birlikte başla" ayarı, gerçek oturum açılışındaki gibi (yalnızca deneme makinesinde): node test/acilis.js KURULUM.exe [ekran görüntüsü klasörü]
const { _electron } = require('playwright'), { spawnSync, spawn } = require('child_process'), fs = require('fs'), path = require('path'), assert = require('assert');
const [setup, out] = [process.argv[2], process.argv[3] || 'ekran'].map((x) => path.resolve(x)); fs.mkdirSync(out, { recursive: true });
const home = path.join(process.env.LOCALAPPDATA, 'Programs', 'Lu Downloader'), exe = path.join(home, 'Lu Downloader.exe'), RUN = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 60000) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() - t > ms) return null; await sleep(500); } };
const ps = (s) => { const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from('$ProgressPreference="SilentlyContinue";[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false;' + s, 'utf16le').toString('base64')], { encoding: 'utf8' }); return (r.stdout + (r.stderr ? '\nHATA ' + r.stderr.slice(0, 400) : '')).trim(); };
const shot = (n) => console.log('görüntü', n, ps(`Add-Type -A System.Windows.Forms,System.Drawing; $s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.join(out, n + '.png')}')`));
const run = () => ps(`(Get-Item '${RUN}\\Run').GetValue('com.lu.downloader')`);
const running = () => /Lu Downloader\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq Lu Downloader.exe'], { encoding: 'utf8' }).stdout), kill = async () => { spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); await until(() => !running(), 20000); };
/** Saatin yanındaki simgelerin adları; gizli olanlar için ok düğmesine basılır. */
const simge = (n) => { const x = ps(`Add-Type -A UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement]; $T=[Windows.Automation.TreeScope]; $B=New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::Button);
$g=$A::RootElement.FindFirst($T::Children,(New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty,'Shell_TrayWnd'))); $h=@($g.FindAll($T::Descendants,$B)); 'çubuk: ' + (($h | % { $_.Current.Name -replace '\\s+',' ' }) -join ' | ');
$o=$h | ? { $_.Current.Name -match 'Hidden Icons|Gizli' } | Select -First 1; if($o){ try { $o.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle() } catch { $o.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }; Start-Sleep 2;
foreach($w in $A::RootElement.FindAll($T::Children,[Windows.Automation.Condition]::TrueCondition)){ if($w.Current.ClassName -match 'Overflow'){ 'gizli: ' + ((@($w.FindAll($T::Descendants,$B)) | % { $_.Current.Name -replace '\\s+',' ' }) -join ' | ') } } }`); console.log(x); shot(n); return x; };
/** Oturum yeni açılmış gibi: Explorer başlangıç programlarını bu oturumda çalıştırdığını unutur ve yeniden başlar. */
const giris = () => ps(`$s=(Get-Process -Id $PID).SessionId; $k="HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SessionInfo\\$s"; Get-ChildItem $k -EA 0 | ? { $_.PSChildName -like '*HasBeenRun' } | Remove-Item -Recurse -Force -EA 0; Stop-Process -Name explorer -Force; Start-Sleep 4; if(-not (Get-Process explorer -EA 0)){ Start-Process explorer }`);
(async () => {
  assert.ok(process.env.CI, 'yalnızca deneme makinesinde: uygulamayı kurar, Explorer\'ı yeniden başlatır');
  let bad = 0; const eq = (ad, a, b) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) bad++; console.log(ok ? '✓' : '✗', ad, ok ? '' : JSON.stringify(a)); }, acik = () => ps("(Get-Process 'Lu Downloader' -EA 0 | ? { $_.MainWindowHandle -ne 0 } | Measure-Object).Count"), var_ = (x) => /Lu Downloader/.test(x.replace(/.*gizli:/s, ''));
  assert.equal(spawnSync(setup, ['/S']).status, 0); const app = await _electron.launch({ executablePath: exe }), w = await app.firstWindow(); await w.waitForSelector('.rail');
  await w.evaluate(() => lu.call('setSettings', { startWithSystem: true, closeToTray: true })); await sleep(1500); eq('kayıt defterindeki komut tırnaklı', run(), `"${exe}" --hidden`);
  spawn('taskmgr', ['/0', '/startup'], { stdio: 'ignore' }); await sleep(6000); shot('acilis-1-gorev-yoneticisi'); spawnSync('taskkill', ['/F', '/IM', 'taskmgr.exe']);
  ps("Start-Process 'ms-settings:startupapps'"); await sleep(9000); shot('acilis-2-ayarlar'); spawnSync('taskkill', ['/F', '/IM', 'SystemSettings.exe']);
  eq('simge saatin yanında', var_(simge('acilis-3-simge')), true); ps('Stop-Process -Name explorer -Force'); await sleep(9000); eq('Explorer çökünce simge geri geliyor', var_(simge('acilis-4-simge')), true);
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {}); if (!(await until(() => !running(), 20000))) await kill();
  // Windows ilk açılış ekranında kaldıysa (GitHub'ın ARM makinesi) Explorer bu oturumda hiçbir başlangıç programını çalıştırmaz: orada denemenin anlamı yok
  if (!/RunStuffHasBeenRun/.test(ps(`(Get-ChildItem ('${RUN}\\Explorer\\SessionInfo\\' + (Get-Process -Id $PID).SessionId) -EA 0).PSChildName -join ','`))) { console.log(`DENENEMEDİ: bu makinede Windows başlangıç programlarını hiç çalıştırmamış; açılış: ${bad} sorun`); process.exit(bad ? 1 : 0); }
  giris(); eq('oturum açılınca başlıyor', !!(await until(running, 150000)), true); await sleep(8000); eq('penceresi görünmüyor', acik(), '0'); eq('simgesi saatin yanında', var_(simge('acilis-5-simge')), true);
  spawn(exe, [], { stdio: 'ignore' }); await sleep(5000); eq('kısayola tıklanınca pencere geliyor', acik(), '1'); shot('acilis-6-pencere'); await kill();
  console.log(`açılış: ${bad} sorun`); process.exit(bad ? 1 : 0);
})();
