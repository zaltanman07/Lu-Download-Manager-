'use strict';
// Windows kurulumu, gerçek makinede: node test/kurulum.js KURULUM.exe TASINABILIR.exe [ekran görüntüsü klasörü]
// Kurar; .torrent ve magnet açar; üzerine yeniden kurar; kaldırır; taşınabilir sürümü çalıştırır.
const { _electron } = require('playwright'); const { spawn, spawnSync } = require('child_process'); const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { server, sha, DATA } = require('./helpers');
const [setup, portable, out] = process.argv.slice(2).map((x) => path.resolve(x)), want = require('../package.json').version;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-kur-')), home = path.join(root, 'Çağrı ğüş', 'Lu Downloader'), exe = path.join(home, 'Lu Downloader.exe'), data = path.join(root, 'veri ğüş'), port = 17980;
const env = { ...process.env, LU_DATA: data, LU_DOWNLOADS: path.join(root, 'inen') }, eq = assert.deepEqual, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kept = path.join(process.env.LOCALAPPDATA, 'lu-downloader-updater'), tools = path.join(process.env.APPDATA, 'Lu Downloader', 'araclar'); // güncelleme için saklanan kurulum kopyası, sonradan inen video araçları
let bad = 0, good = 0;
const until = async (f, ms = 60000) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı: ' + f); await sleep(250); } };
const ps = (s, e = env) => {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from('$ProgressPreference="SilentlyContinue";[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false;' + s, 'utf16le').toString('base64')], { encoding: 'utf8', env: e });
  if (r.status) throw new Error('powershell: ' + r.stderr.slice(0, 600)); return r.stdout.trim();
};
const C = 'HKCU:\\Software\\Classes', RUN = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion';
/** Kurulumun Windows'ta bıraktığı bütün izler tek seferde okunur. clsid: yalnızca buraya kurulan kopyanınki, makinede daha önce başka kopya çalışmış olabilir. */
const state = () => JSON.parse(ps(`function g($k,$n=''){ $v=$null; if(Test-Path -LiteralPath $k){ $v=(Get-Item -LiteralPath $k).GetValue($n); if($v -is [byte[]]){ $v='ikili' } }; $v }
@{ magnet=g '${C}\\magnet\\shell\\open\\command'; proto=g '${C}\\magnet' 'URL Protocol'; torrent=g '${C}\\.torrent'; with=[bool]((Get-Item -LiteralPath '${C}\\.torrent\\OpenWithProgids' -EA 0).Property -contains 'LuDownloader.Torrent');
 cls=g '${C}\\LuDownloader.Torrent\\shell\\open\\command'; cls2=g '${C}\\LuDownloader.Magnet\\shell\\open\\command'; cap=g 'HKCU:\\Software\\LuDownloader\\Capabilities\\UrlAssociations' 'magnet'; reg=g 'HKCU:\\Software\\RegisteredApplications' 'Lu Downloader'; run=g '${RUN}\\Run' 'com.lu.downloader';
 apps=@(Get-ChildItem '${RUN}\\Uninstall' -EA 0 | % { $_.GetValue('DisplayName') + '|' + $_.GetValue('DisplayVersion') } | ? { $_ -like 'Lu Downloader*' });
 clsid=@(Get-ChildItem '${C}\\CLSID' -EA 0 | % { g "$($_.PSPath)\\LocalServer32" } | ? { $_ -like '*\\${path.basename(root)}\\*Lu Downloader.exe' }); hedef=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Programs') + '\\Lu Downloader.lnk').TargetPath;
 links=@(@([Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('Desktop')) | % { Get-ChildItem $_ -Recurse -Filter 'Lu Downloader*.lnk' -EA 0 } | % { $_.Name }) } | ConvertTo-Json -Compress`));
const running = () => /Lu Downloader\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq Lu Downloader.exe'], { encoding: 'utf8' }).stdout);
const install = () => { const t = Date.now(), r = spawnSync(setup, ['/S', '/D=' + home], { windowsVerbatimArguments: true, env }); eq(r.status, 0); return ((Date.now() - t) / 1000).toFixed(1); };
const uninstall = async () => {
  spawnSync(path.join(home, 'Uninstall Lu Downloader.exe'), ['/S'], { env });
  try { await until(() => !fs.existsSync(exe)); await until(() => !state().apps.length); } catch (e) { throw new Error(`${e.message}\nkalan: ${fs.existsSync(home) ? fs.readdirSync(home).join(', ') : 'yok'}\naçık: ${spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout.split('\n').map((l) => l.split('","')[0].slice(1)).filter((x) => /lu down|un_|uninst|xtac|msmpeng/i.test(x)).join(', ')}`); }
  await sleep(500);
};
/** Dosyayı, yeni kapanan programı tarayan antivirüs gibi bir süre silinemez tutar. Start-Sleep, ARM'da modülünü 23 saniyede yüklüyor; dosya o kadar uzun kalırdı. */
const hold = (file, sec) => new Promise((ok) => { spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$f=[IO.File]::Open($env:LU_F,'Open','Read','Read'); 'tutuluyor'; [Threading.Thread]::Sleep(${sec * 1000}); $f.Close()`], { env: { ...env, LU_F: file }, stdio: ['ignore', 'pipe', 'inherit'] }).stdout.once('data', ok); });
const shot = (n) => { if (out) { fs.mkdirSync(out, { recursive: true }); try { ps(`Add-Type -A System.Windows.Forms,System.Drawing; $s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.join(out, n + '.png')}')`); } catch (e) { console.log('ekran görüntüsü alınamadı', e.message.slice(0, 200)); } } };
/** Ekranda gerçekten görünen renkler: Windows'un çizdiği küçült, büyüt, kapat köşesinin sol ucu, hemen yanındaki başlık çubuğu, pencerenin en üst çizgisi. */
const kose = async (w) => { const [x, y] = await w.evaluate(() => { const r = navigator.windowControlsOverlay.getTitlebarAreaRect(); return [(screenX + (outerWidth - innerWidth) / 2 + r.right) * devicePixelRatio, screenY * devicePixelRatio].map(Math.round); }); return ps(`Add-Type -A System.Drawing; $b=New-Object Drawing.Bitmap 12,9; [Drawing.Graphics]::FromImage($b).CopyFromScreen(${x - 6},${y},0,0,$b.Size); $b.GetPixel(10,8).Name + ' ' + $b.GetPixel(1,8).Name + ' ' + $b.GetPixel(1,0).Name`).trim().split(' '); };
/** Çift tıklamadaki gibi Windows kabuğuna açtırır. */
const shell = (what) => ps(`Start-Process -FilePath '${what.replace(/'/g, "''")}'`);
const launch = async (args = []) => { const t = Date.now(), app = await _electron.launch({ executablePath: exe, args, env }), w = await app.firstWindow(); w.setDefaultTimeout(20000); await w.waitForSelector('.rail'); return { app, w, ms: Date.now() - t, call: (...a) => w.evaluate((x) => lu.call(...x), a), quit: async () => { await app.evaluate(({ app: a }) => a.quit()).catch(() => {}); await until(() => !running(), 20000); } }; };
async function t(name, f) { try { const x = await f(); good++; console.log('✓', name, x || ''); } catch (e) { bad++; console.log('✗', name, '\n   ', String(e.stack || e).split('\n').slice(0, 14).join('\n    ')); shot('kurulum-hata-' + bad); if (running()) spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); } }
const LU = `"${exe}" -- "%1"`, hash = 'c'.repeat(40), magnet = `magnet:?xt=urn:btih:${hash}&dn=Deneme%20%C5%9Feyi&tr=http%3A%2F%2F127.0.0.1%3A9%2Fannounce`;

(async () => {
  fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ settings: { language: 'tr', bridgePort: port, phonePort: port + 1, clipboardWatch: false, notifications: false } }));
  const before = state(); console.log('başlangıç', JSON.stringify(before)); eq([before.apps, before.magnet, before.torrent], [[], null, null]);

  await t('başka torrent programı varken onun kaydına dokunulmuyor', async () => {
    ps(`New-Item '${C}\\magnet\\shell\\open\\command' -Force | Out-Null; Set-Item '${C}\\magnet\\shell\\open\\command' '"C:\\baska.exe" "%1"'; New-Item '${C}\\.torrent' -Force | Out-Null; Set-Item '${C}\\.torrent' 'Baska.Torrent'`);
    install(); let s = state(); eq([s.magnet, s.torrent], ['"C:\\baska.exe" "%1"', 'Baska.Torrent']); eq([s.with, s.cls, s.cls2, s.cap, s.reg], [true, LU, LU, 'LuDownloader.Magnet', 'Software\\LuDownloader\\Capabilities']);
    await uninstall(); s = state(); eq([s.magnet, s.torrent, s.with, s.cls, s.cap, s.reg], ['"C:\\baska.exe" "%1"', 'Baska.Torrent', false, null, null, null]); ps(`Remove-Item '${C}\\magnet','${C}\\.torrent' -Recurse -Force`);
  });
  await t('temiz kurulum: dosyalar, kısayollar ve kayıtlar', async () => {
    ps(`New-Item '${C}\\.torrent' -Force | Out-Null; Set-Item '${C}\\.torrent' 'Torrent'`); // 1.2.0'dan kalan kayıt
    const sec = install(), s = state(); eq(s.apps.length, 1); assert.ok(s.apps[0].endsWith('|' + want), s.apps[0]); eq([s.magnet, s.proto, s.torrent, s.with, s.cls], [LU, '', 'LuDownloader.Torrent', true, LU]); eq([...new Set(s.links)], ['Lu Downloader.lnk']); return `(${sec} sn)`;
  });
  await t('açık uygulamaya magnet ve .torrent kabuktan gidiyor', async () => {
    const u = await launch(); shot('kurulum-1-acilis'); shell(magnet); await u.w.waitForSelector('.modal [name=links]'); assert.ok((await u.w.inputValue('.modal [name=links]')).includes(hash)); await u.w.waitForSelector('.modal b:text-is("Deneme şeyi")'); await sleep(300); shot('kurulum-2-magnet'); const k = await kose(u.w); await u.w.keyboard.press('Escape'); await sleep(300); const l = await kose(u.w); eq([k[0] === k[1], l[0] === l[1], k[0] !== l[0]], [true, true, true], `köşe rengi: ${k} / ${l}`); assert.ok(l[2].slice(2).match(/../g).every((c) => parseInt(c, 16) < 80), 'pencerenin üst çizgisi açık renk: ' + l[2]);
    // Masaüstünün ortasında duran pencere ve mini pencere: kenarlarına gözle bakmak için
    await u.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 70, y: 50, width: 860, height: 560 })); await u.call('setSettings', { miniWindow: true }); await sleep(1200); shot('kurulum-5-pencere-ve-mini'); await u.call('setSettings', { miniWindow: false });
    const dir = path.join(root, 'Türkçe klasör'); fs.mkdirSync(dir); const f = path.join(dir, 'özel dosya & (1).torrent'), n = 'deneme şarkısı.bin', b = (s) => `${Buffer.byteLength(s)}:${s}`;
    fs.writeFileSync(f, Buffer.concat([Buffer.from(`d8:announce${b('http://127.0.0.1:9/announce')}4:infod6:lengthi5e4:name${b(n)}12:piece lengthi16384e6:pieces20:`), Buffer.alloc(20, 7), Buffer.from('ee')])); shell(f);
    const i = await until(async () => (await u.call('snapshot')).items.find((x) => x.kind === 'torrent'), 20000); eq(i.name, n); await u.call('remove', [i.id], true); eq(ps('(Get-Process "Lu Downloader" -EA 0 | ? { $_.MainWindowHandle -ne 0 } | Measure-Object).Count'), '1'); await u.quit(); return `(açılış ${u.ms} ms)`;
  });
  await t('kapalıyken magnet ile açılış', async () => { const u = await launch(['--', magnet]); await u.w.waitForSelector('.modal [name=links]'); assert.ok((await u.w.inputValue('.modal [name=links]')).includes(hash)); await u.quit(); });
  const up = async () => { await until(running, 20000); await until(async () => (await fetch(`http://127.0.0.1:${port}/ping`, { method: 'POST', body: '{}', headers: { 'x-lu-token': JSON.parse(fs.readFileSync(path.join(data, 'bridge.json'))).token } })).ok, 20000); await sleep(1500); };
  await t('kapalıyken .torrent kabuktan: açılıyor, dosyanın klasörü kilitli kalmıyor', async () => {
    const dir = path.join(root, 'Kilit ğ'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'bozuk.torrent'), 'x'); ps(`Start-Process -FilePath '${path.join(dir, 'bozuk.torrent')}' -WorkingDirectory '${dir}'`); await up(); shot('kurulum-6-kapaliyken-torrent');
    fs.renameSync(dir, dir + ' 2'); eq(running(), true); spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); await until(() => !running());
  });
  await t('kapalıyken magnet kabuktan: uygulama açılıyor', async () => { shell(magnet); await up(); shot('kurulum-3-kapaliyken-magnet'); spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); await until(() => !running()); });
  await t('bilgisayarla birlikte başlatma ve açıkken üzerine kurulum', async () => {
    let u = await launch(); await u.call('setSettings', { startWithSystem: true }); eq(state().run?.replace(/"/g, ''), `${exe} --hidden`); await u.call('add', { url: 'http://127.0.0.1:9/kalan.zip', paused: true });
    fs.mkdirSync(tools, { recursive: true }); fs.writeFileSync(path.join(tools, 'isaret.txt'), 'x'); install(); await until(() => !running()); eq([fs.readdirSync(tools), fs.existsSync(path.join(kept, 'installer.exe'))], [['isaret.txt'], true]); eq(state().run?.replace(/"/g, ''), `${exe} --hidden`); u = await launch(); const s = await u.call('snapshot'); eq([s.meta.version, s.meta.settings.startWithSystem, s.items.map((i) => i.name)], [want, true, ['kalan.zip']]);
    await u.quit(); ps(`Remove-ItemProperty '${RUN}\\Run' 'com.lu.downloader'`); u = await launch(['--hidden']); await until(() => state().run, 15000); await u.quit(); // silinen kayıt açılışta onarılır
  });
  await t('kapatılınca saatin yanına iniyor, kısayola yeniden tıklanınca geri geliyor', async () => {
    const u = await launch(), open = () => ps('(Get-Process "Lu Downloader" -EA 0 | ? { $_.MainWindowHandle -ne 0 } | Measure-Object).Count'); await u.call('setSettings', { closeToTray: true }); await until(() => open() === '1');
    await u.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await until(() => open() === '0', 15000); await sleep(1000); eq(running(), true); spawn(exe, [], { env, stdio: 'ignore' }); await until(() => open() === '1', 15000); eq(await u.w.evaluate(() => document.visibilityState), 'visible'); await u.quit();
  });
  await t('--hidden ile açılınca pencere görünmüyor', async () => { const p = spawn(exe, ['--hidden'], { env, stdio: 'ignore' }); await until(running); await sleep(5000); eq(ps('(Get-Process "Lu Downloader" -EA 0 | ? { $_.MainWindowHandle -ne 0 } | Measure-Object).Count'), '0'); p.kill(); spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); await until(() => !running()); });
  await t('Windows kapanırken inenler kayda geçiyor', async () => {
    const s = await server({ delay: 400 }), u = await launch(), pick = (l) => l.find((x) => x.name === 'oturum.zip'); await u.call('add', { url: s.url + '/oturum.zip' });
    await until(async () => pick((await u.call('snapshot')).items).downloaded > 3e6); // ilerleme henüz diske işlenmiş sayılmıyor
    ps(`Add-Type -Name W -Namespace L -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'; $h=(Get-Process "Lu Downloader" | ? { $_.MainWindowHandle -ne 0 }).MainWindowHandle; [void][L.W]::SendMessage($h,0x11,[IntPtr]::Zero,[IntPtr]::Zero); [void][L.W]::SendMessage($h,0x16,[IntPtr]1,[IntPtr]::Zero)`);
    const saved = pick(JSON.parse(fs.readFileSync(path.join(data, 'state.json'))).items); assert.ok(saved.downloaded > 3e6, `kayıtta ${saved.downloaded}`); spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); await until(() => !running()); s.close();
  });
  await t('bildirim çıkıyor, Başlat menüsündeki kısayol yerinde kalıyor', async () => {
    const u = await launch(), once = state().hedef; await u.app.evaluate(({ Notification }) => new Promise((r, j) => { const n = (globalThis.dn = new Notification({ title: 'Deneme', body: 'ğüşİı' })); n.on('show', r); n.on('failed', (_e, x) => j(new Error(x))); n.show(); setTimeout(() => j(new Error('bildirim çıkmadı')), 15000); }));
    const s = state(); await u.quit(); eq([s.hedef, s.clsid.length], [once, 1]); assert.ok(once.endsWith('\\Lu Downloader\\Lu Downloader.exe'), once); return JSON.stringify(s.clsid);
  });
  await t('kaldırma: iz kalmıyor (dosyaları o sırada antivirüs tutsa da), liste ve ayarlar duruyor', async () => {
    const u = await launch(); await Promise.all([hold(exe, 5), hold(path.join(home, 'ffmpeg.dll'), 7)]); await uninstall(); await until(() => !fs.existsSync(path.join(home, 'ffmpeg.dll'))); await until(() => !running()); void u; const s = state();
    eq({ magnet: s.magnet, torrent: s.torrent, with: s.with, cls: s.cls, cls2: s.cls2, cap: s.cap, reg: s.reg, run: s.run, apps: s.apps, links: s.links, clsid: s.clsid }, { magnet: null, torrent: null, with: false, cls: null, cls2: null, cap: null, reg: null, run: null, apps: [], links: [], clsid: [] });
    eq([fs.existsSync(tools), fs.existsSync(kept)], [false, false]); assert.ok(fs.existsSync(path.join(data, 'state.json'))); if (fs.existsSync(home)) eq(fs.readdirSync(home), []); if (fs.existsSync(path.join(data, 'hatalar.txt'))) throw new Error('uygulama hata yazmış:\n' + fs.readFileSync(path.join(data, 'hatalar.txt'), 'utf8').slice(0, 1500));
  });
  await t('taşınabilir sürüm: yanındaki klasörde çalışıyor, indiriyor, kayıt bırakmıyor', async () => {
    const s = await server(), dir = path.join(root, 'Taşınabilir ğ'), own = path.join(dir, 'Lu Downloader Veri'), dl = path.join(dir, 'inen'); fs.mkdirSync(own, { recursive: true }); fs.copyFileSync(portable, path.join(dir, 'Lu.exe'));
    fs.writeFileSync(path.join(own, 'state.json'), JSON.stringify({ settings: { language: 'tr', bridgePort: port + 5, phonePort: port + 6, confirmAdd: false, closeToTray: false, baseDir: dl, clipboardWatch: false, notifications: false } }));
    const e = { ...process.env }; delete e.LU_DATA; delete e.LU_DOWNLOADS; const at = Date.now(), p = spawn(path.join(dir, 'Lu.exe'), [], { env: e, stdio: 'ignore' }); let done = false; p.on('exit', () => { done = true; });
    const ask = (q, b = {}) => fetch(`http://127.0.0.1:${port + 5}${q}`, { method: 'POST', body: JSON.stringify(b), headers: { 'x-lu-token': JSON.parse(fs.readFileSync(path.join(own, 'bridge.json'))).token } }).then((r) => r.json());
    const v = await until(() => ask('/ping'), 90000), ms = Date.now() - at; eq(v.version, want); await sleep(2500); shot('kurulum-4-tasinabilir'); eq((await ask('/add', { url: s.url + '/taşınan.zip' })).ok, true);
    const f = await until(() => { const l = fs.existsSync(dl) ? fs.readdirSync(dl, { recursive: true }).filter((x) => x.endsWith('.zip')) : []; return l.length && path.join(dl, l[0]); }); eq(sha(fs.readFileSync(f)), sha(DATA)); await sleep(1500);
    spawnSync('taskkill', ['/IM', 'Lu Downloader.exe']); await until(() => done, 30000); eq(JSON.parse(fs.readFileSync(path.join(own, 'state.json'))).items.map((i) => i.status), ['completed']); eq(fs.existsSync(path.join(own, 'hatalar.txt')), false); const st = state(); eq([st.magnet, st.apps, st.run], [null, [], null]); s.close(); return `(açılış ${(ms / 1000).toFixed(1)} sn)`;
  });
  console.log(`kurulum: ${good} deneme geçti, ${bad} sorun`); spawnSync('taskkill', ['/F', '/T', '/IM', 'Lu Downloader.exe']); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
