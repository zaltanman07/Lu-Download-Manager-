'use strict';
// Uzun kullanım, gerçek uygulamada: xvfb-run -a node test/uzun.js [dakika]   (SEC='torrent|video' yalnızca o adımları koşar)
// Durmadan indirir, duraklatır, siler, pencere açar; video, arşiv, torrent ve telefon sayfası da işin içindedir. Bellek, açık dosya, süreç ve
// geçici klasör baştaki turlarla sondakiler arasında karşılaştırılır: uygulama günlerce saatin yanında açık durur, hiçbiri birikmemeli.
const { _electron } = require('playwright'); const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { execFileSync, spawnSync } = require('child_process');
const { server, sha, DATA, zipOf } = require('./helpers'); const { Tools } = require('../src/core/tools'); const { yap, es } = require('./motor/esler');
const minutes = Number(process.argv[2]) || 10, port = 17992, WIN = process.platform === 'win32', sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-uzun-')), data = path.join(root, 'veri'), dl = path.join(root, 'inen'), vid = path.join(root, 'v'); fs.mkdirSync(vid); fs.mkdirSync(data);
  const tools = new Tools({ dir: path.join(data, 'araclar') }); await tools.ensure();
  execFileSync(tools.ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x360:d=8', '-f', 'lavfi', '-i', 'sine=d=8', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '25', '-hls_time', '2', path.join(vid, 'film.m3u8')]);
  const arc = zipOf(Array.from({ length: 24 }, (_, i) => [`Klasör ${i % 4}/dosya ğ${i}.txt`, `içerik ${i} `.repeat(400)])), small = (n) => DATA.subarray(n * 97, n * 97 + 20000 + ((n * 7919) % 70000));
  const s = await server({ delay: 3, chunk: 262144, route: (q, r) => {
    const u = q.url.split('?')[0], body = u.startsWith('/k/') ? small(parseInt(u.slice(3), 10)) : u.startsWith('/a/') ? arc : null;
    if (u.startsWith('/v/')) { const f = path.join(vid, path.basename(u)); r.setHeader('Content-Type', u.endsWith('m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t'); r.end(fs.readFileSync(f)); return true; }
    if (!body) return false; const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? Number(m[1]) : 0, b = m && m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
    r.writeHead(m ? 206 : 200, { 'Content-Type': 'application/octet-stream', 'Content-Length': b - a + 1, ETag: `"${u}"`, ...(m ? { 'Content-Range': `bytes ${a}-${b}/${body.length}` } : {}) }); r.end(body.subarray(a, b + 1)); return true; } });
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ settings: { bridgePort: port, phonePort: port + 1, language: 'tr', maxConcurrent: 6, extractZip: true, notifications: false, sound: false, clipboardWatch: false } }));
  const before = new Set(fs.readdirSync(os.tmpdir())), exe = process.env.LU_EXE;
  const app = await _electron.launch({ executablePath: exe || require('electron'), args: [...(exe ? [] : [path.join(__dirname, '..')]), '--no-sandbox', '--js-flags=--expose-gc'], env: { ...process.env, LU_DATA: data, LU_DOWNLOADS: dl, LANG: 'tr_TR.UTF-8' } });
  const w = await app.firstWindow(), errs = []; w.on('pageerror', (e) => errs.push(e.message)); w.on('console', (m) => m.type() === 'error' && errs.push(m.text())); w.setDefaultTimeout(20000); await w.waitForSelector('.rail');
  const cdp = await w.context().newCDPSession(w), call = (...a) => w.evaluate((x) => lu.call(...x), a), items = () => w.evaluate(() => [...S.items.values()].map((i) => ({ id: i.id, name: i.name, status: i.status, path: i.path, error: i.error, downloaded: i.downloaded, extracted: i.extracted })));
  const wait = async (f, ms = 90000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı: ' + f + ' ' + JSON.stringify((await items()).filter((i) => i.status !== 'completed').slice(0, 5))); await sleep(80); } };
  const done = async (n) => { const l = await wait(async () => { const x = await items(); return x.length === n && x.every((i) => i.status === 'completed') && x; }); await wait(() => call('meta').then((m) => !m.active)); return l; };
  const empty = async () => { await call('remove', (await items()).map((i) => i.id), true); await w.waitForFunction(() => S.items.size === 0); };
  const pids = () => app.evaluate(({ app: a }) => a.getAppMetrics().map((x) => [x.pid, x.type, (x.memory.privateBytes || x.memory.workingSetSize) / 1024]));
  const handles = (l) => { if (!WIN) return l.reduce((n, [p]) => { try { return n + fs.readdirSync(`/proc/${p}/fd`).length; } catch { return n; } }, 0); const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `[Diagnostics.Process]::GetProcesses() | ? { ${l.map(([p]) => '$_.Id -eq ' + p).join(' -or ')} } | % { $_.HandleCount }`], { encoding: 'utf8', timeout: 60000 }); return r.stdout.split(/\s+/).filter(Boolean).reduce((n, x) => n + Number(x), 0); };
  const see = (q, state) => w.locator(q).first().waitFor({ state }); // waitForSelector'ın döndürdüğü öğe, kapanan pencereyi bellekte tutar; sızıntı gibi görünür
  const helpers = () => (WIN ? spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 60000 }).stdout : spawnSync('ps', ['-eo', 'comm'], { encoding: 'utf8', timeout: 60000 }).stdout).split('\n').filter((x) => /yt-dlp|ffmpeg|deno/i.test(x)).length, idle = helpers();
  const temps = () => fs.readdirSync(os.tmpdir()).filter((x) => !before.has(x) && !/playwright|chromium|\.org\.|scoped_dir|^ns\w+\.tmp|__PSScript|^w(ct|su)\w+\.tmp$|^ListSync$/i.test(x)); // wct, wsu, ListSync: OneDrive'ın
  let step = 'açılış', since = Date.now();
  const watch = setInterval(async () => { // takılırsa nerede takıldığı görülsün
    if (Date.now() - since < 240000) return; clearInterval(watch); const ask = (p) => Promise.race([p.then((x) => 'yanıt veriyor ' + x, (e) => 'hata: ' + e.message), sleep(8000).then(() => 'YANIT VERMİYOR')]);
    console.log(`✗ ${k}. turda "${step}" 4 dakikadır bitmiyor. Ana süreç: ${await ask(app.evaluate(() => process.getActiveResourcesInfo().join()))}, arayüz: ${await ask(w.evaluate(() => JSON.stringify([...S.items.values()].map((i) => [i.name, i.status, i.phase, i.downloaded]).slice(0, 6))))}`); process.exit(1);
  }, 5000);

  /** Bir turun ölçümü. Çöp toplandıktan sonra bakılır, yoksa sayılar rastgele oynar. */
  async function measure() {
    await sleep(700); await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); const { usedSize } = await cdp.send('Runtime.getHeapUsage'), d = await cdp.send('Memory.getDOMCounters');
    const [heap, ext, res] = await app.evaluate(() => { globalThis.gc(); globalThis.gc(); const x = process.memoryUsage(); return [x.heapUsed / 1e6, (x.external + x.arrayBuffers) / 1e6, process.getActiveResourcesInfo().length]; }), l = await pids();
    return { arayüz: usedSize / 1e6, düğüm: d.nodes, dinleyici: d.jsEventListeners, ana: heap, dış: ext, kaynak: res, bellek: l.reduce((n, x) => n + x[2], 0), süreç: l.length, dosya: handles(l), geçici: temps().length };
  }
  const steps = {
    async küçük(k) { // yüzlerce küçük dosya: hepsi doğru mu, silinince geride kalan var mı
      await call('addMany', Array.from({ length: 150 }, (_, i) => ({ url: `${s.url}/k/${k * 150 + i}.bin` }))); const l = await done(150);
      for (const i of l) { const n = parseInt(path.basename(i.path), 10); assert.equal(sha(fs.readFileSync(i.path)), sha(small(n)), i.path); }
    },
    async büyük(k) { // parçalı dosyalar, inerken duraklatıp sürdürerek
      await call('addMany', Array.from({ length: 4 }, (_, i) => ({ url: `${s.url}/b/${k}-${i}.zip?${k}` }))); await wait(async () => (await items()).some((i) => i.downloaded > 1e6));
      for (let i = 0; i < 2; i++) { await call('pauseAll'); await sleep(250); await call('resumeAll'); await sleep(300); }
      for (const i of await done(4)) assert.equal(sha(fs.readFileSync(i.path)), sha(DATA), i.path);
    },
    async arşiv(k) { await call('addMany', [1, 2, 3].map((i) => ({ url: `${s.url}/a/${k}-${i}.zip` }))); for (const i of await done(3)) { await wait(async () => (await items()).find((x) => x.id === i.id).extracted); const to = (await items()).find((x) => x.id === i.id).extracted; assert.equal(fs.readdirSync(to, { recursive: true }).filter((x) => x.endsWith('.txt')).length, 24, to); fs.rmSync(to, { recursive: true }); } }, // indirme silinince açılmış klasör bilerek kalır, içindekiler kullanıcınındır
    async video(k) { await call('add', { url: `${s.url}/v/film.m3u8?${k}`, kind: 'media', name: `Film ${k}` }); const [i] = await done(1); assert.ok(fs.statSync(i.path).size > 50000, i.path); },
    async kesilen(k) { await call('add', { url: `${s.url}/v/film.m3u8?kes${k}`, kind: 'media', name: `Kesilen ${k}` }); await call('add', { url: `${s.url}/b/kes-${k}.zip` }); await sleep(900); }, // inerken silinir
    async torrent(k) { // biri hiç eşi olmayan, biri gerçekten inen, biri inerken silinen
      const tor = yap(`Albüm ${k}`, [{ path: ['CD1', 'şarkı.bin'], d: DATA.subarray(k * 13, k * 13 + 6e6) }, { path: ['kapak.jpg'], d: small(k) }]), magnet = (t, at) => `magnet:?xt=urn:btih:${t.hash}&dn=Deneme&tr=http%3A%2F%2F127.0.0.1%3A9%2Fannounce${at ? '&x.pe=' + at : ''}`, undo = [], a = await es((f) => undo.push(f), tor);
      await call('add', { url: magnet({ hash: (k + 4096).toString(16).padStart(40, 'a') }) }); await call('add', { url: magnet(tor, a.addr) }); const i = await wait(async () => (await items()).find((x) => x.status === 'completed'));
      assert.equal(sha(fs.readFileSync(path.join(i.path, 'CD1', 'şarkı.bin'))), sha(DATA.subarray(k * 13, k * 13 + 6e6)), i.path);
      const half = yap(`Yarım ${k}`, [{ d: DATA.subarray(k * 17, k * 17 + 9e6) }]), b = await es((f) => undo.push(f), half, { uploadLimit: 3e6 }); await call('add', { url: magnet(half, b.addr) }); await wait(async () => (await items()).some((x) => x.status === 'downloading' && x.downloaded > 5e5)); await empty(); for (const f of undo) await f();
    },
    async telefon() { await call('setSettings', { phoneOn: true }); await sleep(300); await fetch(`http://127.0.0.1:${port + 1}/`).then((r) => r.text()).catch(() => ''); await call('setSettings', { phoneOn: false }); },
    async pencereler() {
      await call('addMany', Array.from({ length: 12 }, (_, i) => ({ url: `${s.url}/k/${900000 + i}.bin`, paused: true })));
      for (let i = 0; i < 3; i++) {
        await w.keyboard.press('Control+n'); await see('.modal [name=links]'); await w.fill('.modal [name=links]', `${s.url}/k/${i}.bin\n${s.url}/k/${i + 1}.bin`); await sleep(500); await w.keyboard.press('Escape'); await see('.modal', 'detached');
        await w.locator('.row').nth(i).click({ button: 'right' }); await see('.menu'); await w.keyboard.press('Escape'); await w.locator('.row').nth(i).click();
        await w.keyboard.press('Control+k'); await see('.modal input, .pal input'); await w.keyboard.type('ayar'); await sleep(100); await w.keyboard.press('Escape'); await sleep(100);
      }
      await w.click('.rail [data-a=settings], .rail button:has-text("Ayarlar")'); await see('.modal'); for (const b of await w.locator('.modal nav button, .modal .tabs button').all()) { await b.click(); await sleep(60); } await w.keyboard.press('Escape'); await see('.modal', 'detached');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide()); await sleep(400); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show()); await sleep(200);
    },
  };
  const log = [], t0 = Date.now(); let k = 0, total = 0;
  console.log('başta', JSON.stringify(await measure(), (_k, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)));
  while (Date.now() - t0 < minutes * 60000 || k < 6) {
    const t = Date.now(); for (const [name, f] of Object.entries(steps)) { if (process.env.SEC && !new RegExp(process.env.SEC).test(name)) continue; step = name; since = Date.now(); try { await f(k); total += (await items()).filter((i) => i.status === 'completed').length; await empty(); } catch (e) { throw new Error(`${k}. turda ${name}: ${e.stack}`); } }
    step = 'ölçüm'; since = Date.now(); await wait(() => helpers() <= idle, 20000); const m = await measure(); log.push(m); k++;
    console.log(`${String(k).padStart(3)}. tur ${((Date.now() - t) / 1000).toFixed(0)} sn:`, Object.entries(m).map(([n, v]) => `${n} ${v < 100 && v % 1 ? v.toFixed(1) : Math.round(v)}`).join(', '));
  }
  // İlk iki tur ısınma sayılır: önbellekler, yt-dlp'nin ilk açılışı, torrent motoru
  const mean = (l, n) => l.reduce((a, x) => a + x[n], 0) / l.length, a = log.slice(2, 5), b = log.slice(-3), room = { arayüz: 4, düğüm: 400, dinleyici: 60, ana: 8, dış: 12, kaynak: 6, bellek: 90, süreç: 1, dosya: 80, geçici: 1 }, grown = Object.keys(room).filter((n) => mean(b, n) - mean(a, n) > room[n]);
  console.log(`${total} indirme, ${k} tur, ${((Date.now() - t0) / 60000).toFixed(1)} dakika. Değişim:`, Object.keys(room).map((n) => `${n} ${mean(a, n).toFixed(1)} → ${mean(b, n).toFixed(1)}`).join(', ')); if (temps().length) console.log('geçici klasörde:', temps().join(', '));
  step = 'kapanış'; since = Date.now(); const gone = new Promise((r) => app.process().once('exit', r)); await app.evaluate(({ app: x }) => x.quit()).catch(() => {}); await gone; await sleep(1500);
  const left = helpers() - idle, folders = (fs.existsSync(dl) ? fs.readdirSync(dl, { recursive: true }) : []).filter((f) => fs.statSync(path.join(dl, f)).isFile()), wrote = path.join(data, 'hatalar.txt');
  const found = { biriken: grown, 'açık kalan program': left, 'silinmeyen dosya': folders.length ? [folders.length, ...folders.slice(0, 6)] : [], 'arayüz hatası': errs.slice(0, 3), 'hata kaydı': fs.existsSync(wrote) ? fs.readFileSync(wrote, 'utf8').slice(0, 900) : '' };
  assert.deepEqual(found, { biriken: [], 'açık kalan program': 0, 'silinmeyen dosya': [], 'arayüz hatası': [], 'hata kaydı': '' });
  s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); console.log('uzun: hiçbir şey birikmiyor'); process.exit();
})().catch((e) => { console.log('✗', String(e.stack || e).slice(0, 2500)); process.exit(1); });
