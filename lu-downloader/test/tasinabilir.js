'use strict';
// Taşınabilir sürüm, gerçek Windows'ta: node test/tasinabilir.js TASINABILIR.exe. SEC='düzenli ifade': yalnızca adı uyan adımlar (son dördü tek başına da koşar)
// Açıkken yeniden tıklama, art arda tıklama, kapanırken tıklama, iki ayrı klasördeki kopya, öldürülen kopyanın artığı, yazılamayan klasör.
const { chromium } = require('playwright'); const { vhd } = require('./vhd'); const { spawn, spawnSync } = require('child_process'); const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const file = path.resolve(process.argv[2]), root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-tas-')), eq = assert.deepEqual, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0, good = 0, port = 18100;
const until = async (f, ms = 60000) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı: ' + f); await sleep(100); } };
const ps = (s) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false;' + s], { encoding: 'utf8' }).stdout.trim();
/** Çalışan ana süreçler: [süreç no, programın klasörü] */
const mains = () => ps(`Get-CimInstance Win32_Process -Filter "Name='Lu Downloader.exe'" | ? { $_.CommandLine -notmatch '--type=' } | % { "$($_.ProcessId)|$(Split-Path $_.ExecutablePath)" }`).split(/\r?\n/).filter(Boolean).map((l) => l.split('|'));
const kill = (...a) => spawnSync('taskkill', ['/F', ...a]), list = (d) => fs.readdirSync(d, { recursive: true }).filter((x) => x !== 'acik').sort(), alive = (pid) => { try { process.kill(+pid, 0); return true; } catch { return false; } };
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((x) => /^LuDownloader-|^ns\w+\.tmp$/.test(x) && fs.existsSync(path.join(os.tmpdir(), x, 'resources')) || fs.existsSync(path.join(os.tmpdir(), x, 'app', 'resources')));

/** Klasöre konmuş bir kopya: kendi verisi, kendi bağlantı noktaları. */
function copy(name, base = root, set = {}) {
  const dir = path.join(base, name), own = path.join(dir, 'Lu Downloader Veri'), exe = path.join(dir, 'Lu.exe'), [cdp, node, bridge] = [port++, port++, port++]; port += 3; fs.mkdirSync(own, { recursive: true }); fs.copyFileSync(file, exe);
  fs.writeFileSync(path.join(own, 'state.json'), JSON.stringify({ settings: { language: 'tr', bridgePort: bridge, closeToTray: true, baseDir: path.join(dir, 'inen'), clipboardWatch: false, notifications: false, ...set } }));
  const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(PORTABLE_|LU_)/.test(k)) delete env[k];
  const c = {
    dir, own, exe, runs: [],
    run(args = [], cwd = dir, file = exe) { const p = spawn(file, [...args, '--remote-debugging-port=' + cdp, '--inspect=' + node], { env, cwd, stdio: 'ignore' }), r = { p, done: false }; p.on('exit', (code) => { r.done = true; r.code = code; }); c.runs.push(r); return r; },
    /** Açık olanın penceresi. */
    async page(ms = 90000) { await c.browser?.close().catch(() => {}); c.browser = await until(() => chromium.connectOverCDP('http://127.0.0.1:' + cdp), ms); const w = await until(() => c.browser.contexts()[0].pages().find((p) => /index\.html/.test(p.url())), 20000); await w.waitForSelector('.rail'); return w; },
    visible: () => c.main("require('electron').BrowserWindow.getAllWindows()[0].isVisible()"),
    /** Ana süreçte kod çalıştırır. */
    async main(code) { const [t] = await until(async () => (await fetch(`http://127.0.0.1:${node}/json/list`)).json()), s = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { s.onopen = r; s.onerror = j; }); try { return await new Promise((r, j) => { s.onmessage = (m) => { const v = JSON.parse(m.data).result; if (v.exceptionDetails) j(new Error(JSON.stringify(v.exceptionDetails).slice(0, 400))); else r(v.result.value); }; s.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true } })); }); } finally { s.close(); } },
    /** Penceredeki × düğmesi. */
    x: () => c.main("{ const { BrowserWindow } = require('electron'); setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 50); 0 }"), // require yalnızca kod ilk çalışırken var
    async hide() { await c.x(); await until(async () => (await c.visible()) === false, 15000); },
    async quit(w) { await w.evaluate(() => lu.call('setSettings', { closeToTray: false })); const m = mains().map(([p]) => p); await c.x(); await c.browser.close().catch(() => {}); return m; },
    async over(ms = 30000) { await until(() => c.runs.every((r) => r.done), ms); },
    /** Yalnızca ilk açan betik sürüyor. */
    async first() { await until(() => c.runs.slice(1).every((r) => r.done), 60000); eq(c.runs[0].done, false); },
  };
  return c;
}
const SEC = new RegExp(process.env.SEC || '');
async function t(name, f) { if (!SEC.test(name)) return; const t0 = Date.now(); try { const x = await f(); good++; console.log('✓', name, x || ''); } catch (e) { bad++; console.log('✗', name, `(${sn(Date.now() - t0)})`, '\n   ', String(e.stack || e).split('\n').slice(0, 9).join('\n    ')); console.log('    çalışanlar:', ps("Get-CimInstance Win32_Process | ? { $_.Name -match '^Lu( Downloader)?\\.exe$' -and $_.CommandLine -notmatch '--type=' } | % { '' + $_.ProcessId + ' < ' + $_.ParentProcessId + ' ' + $_.CommandLine }").replace(/\r?\n/g, '\n      '), '\n    dinleyenler:', ps('Get-NetTCPConnection -State Listen | ? { $_.LocalPort -ge 18100 -and $_.LocalPort -lt 18200 } | % { "$($_.LocalPort):$($_.OwningProcess)" }').replace(/\r?\n/g, ' ')); } }
const sn = (ms) => (ms / 1000).toFixed(1) + ' sn';

(async () => {
  const a = copy('Çanta ğ'); let w, dir, files, at;
  const folder = (name) => { const b = path.join(root, name); fs.mkdirSync(b); fs.writeFileSync(path.join(b, 'bozuk.torrent'), 'x'); return b; }, broken = () => w.waitForSelector('.toast:has-text("Torrent açılamadı")', { timeout: 60000 });
  await t('ilk açılış, tıklanan .torrent ile', async () => { at = Date.now(); a.run(['bozuk.torrent'], folder('ilk')); w = await a.page(); const ms = Date.now() - at; await broken(); [[, dir]] = mains(); files = list(dir); assert.ok(files.length > 50); return `(${sn(ms)}, ${files.length} dosya)`; });
  await t('tıklanan dosyanın klasörü kilitli kalmıyor; açılış bilgileri Lu\'nun açacağı programlara geçmiyor', async () => {
    fs.renameSync(path.join(root, 'ilk'), path.join(root, 'ilk 2')); eq(await a.main("Object.keys(process.env).filter((k) => /^(PORTABLE_|LU_)/.test(k)).join()"), ''); eq(await a.main("require('electron').app.getPath('userData')"), path.join(fs.realpathSync.native(a.dir), 'Lu Downloader Veri'));
  });
  await t('saatin yanındayken yeniden tıklanınca pencere hemen geliyor, açık olanın dosyalarına dokunulmuyor', async () => {
    await a.hide(); at = Date.now(); const r = a.run(['https://ornek.test/verilen.zip']); await until(() => a.visible(), 90000); const ms = Date.now() - at;
    await w.waitForSelector('.modal:has-text("verilen.zip")', { timeout: 20000 }); await w.keyboard.press('Escape'); await until(() => r.done, 60000); eq(list(dir), files); eq(mains().length, 1); assert.ok(ms < 6000, `${sn(ms)} sürdü`); return `(${sn(ms)})`;
  });
  await t('göreli yoldaki .torrent başka klasörden verilince bulunuyor', async () => { await w.waitForSelector('.toast', { state: 'detached' }); a.run(['bozuk.torrent'], folder('başka')); await broken(); await a.first(); fs.renameSync(path.join(root, 'başka'), path.join(root, 'başka 2')); });
  await t('aynı dosyaya başka yazılışla (uzun ad, büyük harf) tıklanınca da açık olan geliyor', async () => { const file = fs.realpathSync.native(a.exe).toUpperCase(); assert.notEqual(file, a.exe); await a.hide(); at = Date.now(); a.run([], a.dir, file); await until(() => a.visible(), 90000); const ms = Date.now() - at; await a.first(); eq(list(dir), files); eq(mains().length, 1); assert.ok(ms < 6000, `${sn(ms)} sürdü`); return `(${sn(ms)})`; });
  await t('açılış betiği öldürülse de uygulama sürüyor, yeniden tıklanınca o geliyor', async () => {
    kill('/IM', 'Lu.exe'); await sleep(500); await a.hide(); a.run(); await until(() => a.visible(), 60000); await a.over(); eq(list(dir), files); eq(mains().length, 1);
  });
  await t('kapanınca geçici klasör siliniyor', async () => { await a.quit(w); await until(() => !mains().length); a.run(); w = await a.page(); await a.quit(w); await a.over(); await until(() => !leftovers().length, 15000); });
  await t('art arda üç tıklama: tek uygulama açılıyor, dosyaları eksiksiz', async () => { for (let i = 0; i < 3; i++) { a.run(); await sleep(350); } w = await a.page(); await until(() => a.runs.filter((r) => !r.done).length === 1, 60000); await sleep(1500); const m = mains(); eq(m.length, 1); eq(list(m[0][1]), files); eq(await a.visible(), true); });
  await t('kapanırken tıklanınca pencere görünüp kaybolmuyor, kapanış bitince bağlantıyla açılıyor', async () => {
    await a.main("{ const { app } = require('electron'), { Manager } = require(app.getAppPath() + '/src/core/manager'), asil = Manager.prototype.close; Manager.prototype.close = async function () { await new Promise((r) => setTimeout(r, 5000)); return asil.call(this); }; 0 }");
    const [eski] = await a.quit(w); await sleep(700); a.run(['https://ornek.test/geri.zip']); await sleep(1500); await until(() => !alive(eski), 30000);
    // Yeni açılana ana süreçten bakılır: Windows, eskisinin dinlediği hata ayıklama kapısını onun başlattığı programa da geçiriyor, yenisi orada dinleyemiyor.
    await until(() => a.main("require('electron').BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`[...document.querySelectorAll('.modal')].some((x) => x.textContent.includes('geri.zip'))`)"), 90000);
    const m = mains(); eq(m.length, 1); eq(list(m[0][1]), files); eq(leftovers().length, 1); eq(await a.visible(), true); await a.x(); await a.over(); await until(() => !mains().length && !leftovers().length, 15000); a.run(); w = await a.page();
  });
  await t('başka klasördeki kopya ayrı çalışıyor; biri kapanınca öbürünün dosyaları duruyor', async () => {
    const b = copy('İkinci'); b.run(); const v = await b.page(); await until(() => mains().length === 2, 20000); const all = mains().map(([, d]) => d); assert.notEqual(all[0], all[1]); await a.quit(w); await until(() => mains().length === 1); await sleep(4000); eq(list(mains()[0][1]), files); await v.click('.bar [data-a=add]'); await v.waitForSelector('.modal'); await v.keyboard.press('Escape'); await b.quit(v); await b.over();
  });
  await t('öldürülen kopyanın artığı bir sonraki açılışta temizleniyor', async () => { a.run(); w = await a.page(); kill('/IM', 'Lu.exe'); kill('/T', '/IM', 'Lu Downloader.exe'); await until(() => !mains().length); await sleep(1000); eq(leftovers().length, 1); a.run(); w = await a.page(); eq(list(mains()[0][1]), files); await a.quit(w); await a.over(); await until(() => !leftovers().length, 15000); });
  /** Klasörüne yazamayan kopya. */
  const elsewhere = async (c, had = false) => {
    const usual = path.join(process.env.APPDATA, 'Lu Downloader'), state = path.join(usual, 'state.json'); eq(fs.existsSync(state), false); assert.throws(() => fs.writeFileSync(path.join(c.dir, 'x'), ''), 'klasöre yazılabiliyor');
    try { const r = c.run(), at = Date.now(); r.p.on('exit', (code) => console.log(`    betik ${sn(Date.now() - at)} sonra ${code} koduyla bitti`)); const v = await c.page(); await v.waitForSelector('.toast:has-text("klasöre yazılamıyor"), .toast:has-text("folder is not writable")'); eq(await c.main("require('electron').app.getPath('userData')"), usual); await c.quit(v); await c.over(); eq([fs.existsSync(state), fs.existsSync(c.own)], [true, had]); }
    catch (e) { console.log('    ', fs.existsSync(usual) ? list(usual).slice(0, 40).join(' ') : 'veri klasörü yok'); try { console.log(fs.readFileSync(path.join(usual, 'hatalar.txt'), 'utf8').slice(0, 1500)); } catch {} throw e; }
    finally { if (!c.runs.every((r) => r.done)) { kill('/IM', 'Lu.exe'); kill('/T', '/IM', 'Lu Downloader.exe'); await sleep(1500); } fs.rmSync(usual, { recursive: true, force: true }); }
  };
  await t('klasörüne yazılamıyorsa (Program Files gibi) verileri Windows\'un olağan yerinde tutuyor ve bunu söylüyor', async () => {
    const c = copy('Kilitli'); fs.rmSync(c.own, { recursive: true }); eq(spawnSync('icacls', [c.dir, '/deny', '*S-1-1-0:(OI)(CI)(WD,AD)']).status, 0); try { await elsewhere(c); } finally { spawnSync('icacls', [c.dir, '/remove:d', '*S-1-1-0']); }
  });
  await t('bildirim saatin yanındaki simgeden çıkıyor, tıklanınca açılıyor; Başlat menüsünde ve kayıt defterinde iz yok, eski sürümün ölü kısayolu siliniyor', async () => {
    const lnk = path.join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Lu Downloader.lnk'), kayit = () => ps("Get-ChildItem HKCU:\\Software\\Classes\\CLSID -EA 0 | % { (Get-ItemProperty \"$($_.PSPath)\\LocalServer32\" -EA 0).'(default)' } | ? { $_ -like '*Lu Downloader.exe' }"), once = kayit(); // makinede daha önce başka kopya bildirim çıkarmış olabilir
    fs.rmSync(lnk, { force: true });
    ps(`$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}'); $s.TargetPath='${path.join(os.tmpdir(), 'nsx1234.tmp', 'app', 'Lu Downloader.exe')}'; $s.Save()`); eq(fs.existsSync(lnk), true);
    const c = copy('Bildirim', root, { clipboardWatch: true, notifications: true }); c.run(); const v = await c.page(); eq(fs.existsSync(lnk), false); await c.hide();
    await c.main("{ const { Tray, clipboard } = require('electron'), d = Tray.prototype.displayBalloon; globalThis.balon = []; Tray.prototype.displayBalloon = function (o) { globalThis.simge = this; this.once('balloon-show', () => balon.push('çıktı')); balon.push(o.title + ': ' + o.content); return d.call(this, o); }; clipboard.writeText('https://ornek.test/pano.zip'); 0 }");
    await until(async () => /çıktı/.test(await c.main('balon.join()')), 30000); const b = await c.main('balon.join()'); await sleep(1500); eq([fs.existsSync(lnk), kayit()], [false, once]);
    await c.main("simge.emit('balloon-click'); 0"); await v.waitForSelector('.modal:has-text("pano.zip")'); eq(await c.visible(), true); await v.keyboard.press('Escape'); await c.quit(v); await c.over(); return `(${b})`;
  });
  for (const had of [false, true]) await t(`yazmaya kapalı USB bellekten de açılıyor (${had ? 'daha önce kullanılmış' : 'ilk kez'})`, async () => { const d = vhd('fat32', 600); try { const c = copy('Lu', d.kok); if (!had) fs.rmSync(c.own, { recursive: true }); const h = fs.openSync(c.exe, 'r+'); fs.fsyncSync(h); fs.closeSync(h); d.cek(); d.tak(true); assert.ok(fs.readFileSync(c.exe).equals(fs.readFileSync(file)), 'kopyalanan dosya diske eksik geçmiş'); await elsewhere(c, had); } finally { d.birak(); } });
  console.log(`taşınabilir: ${good} deneme geçti, ${bad} sorun`); kill('/T', '/IM', 'Lu.exe'); kill('/T', '/IM', 'Lu Downloader.exe'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
