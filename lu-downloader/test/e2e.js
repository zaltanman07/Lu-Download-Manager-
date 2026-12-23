'use strict';
// Uçtan uca: gerçek uygulama + gerçek Chromium + eklenti. Çalıştır: xvfb-run -a node test/e2e.js arayuz|eklenti [ekran görüntüsü klasörü]
const { _electron, chromium } = require('playwright'); const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process'); const { server, sha, DATA, until, eklentili, eklentiHazir } = require('./helpers');
const part = process.argv[2], out = process.argv[3], port = { arayuz: 17946, eklenti: 17947 }[part]; if (!port) throw new Error('bölüm adı gerekli: arayuz ya da eklenti'); const step = (s) => console.log('✓', s);
if (out) fs.mkdirSync(out, { recursive: true });
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-e2e-')), data = path.join(root, 'veri'), dl = path.join(root, 'inen');
  const vid = path.join(root, 'v'); fs.mkdirSync(vid);
  if (part === 'eklenti') {
  const { Tools } = require('../src/core/tools'); const tools = new Tools({ dir: path.join(data, 'araclar') }); await tools.ensure(); // sabit özetlerle indirme de burada sınanır
  execFileSync(tools.ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x360:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '25', '-hls_time', '2', path.join(vid, 'film.m3u8')]); globalThis.probeBin = tools.ffprobe;
  fs.writeFileSync(path.join(vid, 'ana.m3u8'), '#EXTM3U\n' + [[1400000, '1280x720', 'film.m3u8?hd'], [500000, '640x360', 'film.m3u8']].map(([b, r, f]) => `#EXT-X-STREAM-INF:BANDWIDTH=${b},RESOLUTION=${r}\n${f}\n`).join(''));
  }
  const s = await server({ delay: 500, chunk: 40000, route: (q, r) => {
    const u = q.url.split('?')[0];
    if (u === '/sayfa') { r.setHeader('Content-Type', 'text/html'); r.end('<title>Test</title><a id=z href="/tarayici.zip" download>zip</a> <a href="/b.pdf">b</a><script>fetch("/v/film.m3u8")</script>'); return true; }
    if (u === '/izle') { r.setHeader('Content-Type', 'text/html'); r.end('<title>Film</title><body style="margin:40px;background:#345"><video width=640 height=360 style="background:#000"></video><script>fetch("/v/ana.m3u8")</script>'); return true; }
    if (u.startsWith('/v/')) { const f = path.join(vid, path.basename(u)); if (!fs.existsSync(f)) { r.writeHead(404); r.end(); return true; } r.setHeader('Content-Type', u.endsWith('m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t'); r.end(fs.readFileSync(f)); return true; }
    if (u === '/yok.zip') { r.writeHead(404); r.end(); return true; } } });
  fs.mkdirSync(data, { recursive: true }); fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ settings: { bridgePort: port, phonePort: port + 10, language: 'tr' } }));
  const app = await _electron.launch({ ...(process.env.LU_EXE ? { executablePath: process.env.LU_EXE, args: ['--no-sandbox'] } : { executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox'] }), env: { ...process.env, LU_DATA: data, LU_DOWNLOADS: dl, LANG: 'tr_TR.UTF-8' } });
  const w = await app.firstWindow(); const errs = []; w.on('pageerror', (e) => errs.push(e)); w.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await w.waitForSelector('.rail'); await w.evaluate(() => lu.call('setSettings', { language: 'tr' })); await w.waitForTimeout(700);
  const pic = async (n) => { if (out) await w.screenshot({ path: path.join(out, n + '.png') }); };
  const items = () => w.evaluate(() => [...S.items.values()].map((i) => ({ ...i, hist: 0 }))); const named = async (n) => (await items()).find((i) => i.name.startsWith(n));
  const wait = async (f, ms = 60000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı ' + f + JSON.stringify(await items())); await new Promise((r) => setTimeout(r, 200)); } };
  if (part === 'arayuz') {
  await pic('1-bos');

  await w.click('.bar [data-a=add]'); await w.fill('[name=links]', s.url + '/proje-arsivi.zip'); await w.waitForSelector('.st:has-text("MB")'); await pic('2-ekle'); await w.click('.modal .go'); step('tekli ekleme');
  await app.evaluate(({ clipboard, ClipboardItem }, u) => clipboard.write([new ClipboardItem({ 'text/plain': 'metin', 'text/html': `<a href="${u}/rapor.pdf">r</a><a href="${u}/konser.mp4">k</a><a href="${u}/album.flac">a</a><a href="${u}/yok.zip">y</a>` })]), s.url);
  await w.click('.bar [data-a=clip]'); await w.waitForSelector('.tbl label:nth-child(4)'); await w.waitForTimeout(900); await pic('3-toplu'); await w.click('.modal .go'); step('panodan toplu (HTML bağlantıları)');
  await wait(async () => (await items()).length === 5); await w.waitForTimeout(1200); await w.locator('.row:has-text("proje")').click(); await w.waitForTimeout(1800); await pic('4-liste');
  s.delay = 0;
  await wait(async () => (await items()).filter((i) => i.status === 'completed').length === 4 && (await named('yok')).status === 'error');
  for (const [n, d] of [['proje-arsivi.zip', 'Arşivler'], ['rapor.pdf', 'Belgeler'], ['konser.mp4', 'Video'], ['album.flac', 'Müzik']]) assert.equal(sha(fs.readFileSync(path.join(dl, 'Lu Downloader', d, n))), sha(DATA)); step('dosyalar doğru klasörde ve bozulmamış');
  await w.waitForTimeout(700); await pic('5-biten');
  } else {

  const ext = path.join(data, 'tarayici-eklentisi'); assert.ok(fs.existsSync(path.join(ext, 'config.json')));
  // Kurulu Chrome ya da Edge'de eklenti kullanıcının yaptığı gibi kurulur: yol kopyalanır, tarayıcının klasör penceresine yapıştırılır.
  const elle = process.platform !== 'win32' ? undefined : async (b) => {
    await w.click('.rail [data-a=settings]'); await w.click('[data-p="Tarayıcı"]'); await w.click('.ext'); await w.waitForSelector('.toast:has-text("kopyalandı")'); await pic('16-eklenti-kurma');
    const p = b.pages()[0], shot = (n) => p.screenshot({ path: path.join(out || root, n + '.png') }).catch(() => {}); await p.goto('chrome://extensions'); await p.waitForTimeout(1500); await shot('17-uzantilar');
    await p.locator('#devMode, #developer-mode, [role=switch][aria-label*="eveloper"]').first().click({ timeout: 8000 }); await p.waitForTimeout(500); await shot('18-gelistirici'); await p.locator('#loadUnpacked, button:has-text("Load unpacked")').first().click({ timeout: 8000 }); await p.waitForTimeout(2500);
    execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -A System.Windows.Forms,System.Drawing; function s($n) { $s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.resolve(out || root)}\' + $n + '.png') }; [Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -m 700; s '19-klasor-penceresi'; [Windows.Forms.SendKeys]::SendWait('{ENTER}'); Start-Sleep 2; s '20-yuklendi'`]);
    await w.waitForSelector('h4:text-is("Tarayıcı eklentisi: Bağlı")', { timeout: 15000 }); await pic('21-bagli'); await w.keyboard.press('Escape'); step('eklenti elle kuruldu, uygulama "Bağlı" diyor');
  };
  const { b, worker } = await eklentili(chromium, path.join(root, 'krom'), ext, { elle }), swk = await worker(); await b.addCookies([{ name: 'oturum', value: '42', url: s.url }]);
  const swLog = []; swk.on('console', (m) => swLog.push(m.text())); const p = await b.newPage(); await eklentiHazir(p, swk, s.url + '/sayfa');
  // Playwright indirmeleri kendi üstlenir; tarayıcının gerçek davranışını geri aç.
  await (await b.newCDPSession(p)).send('Browser.setDownloadBehavior', { behavior: 'default' });
  await p.click('#z'); await w.waitForSelector('.modal .st:has-text("MB")', { timeout: 15000 }); assert.equal(await w.inputValue('[name=name]'), 'tarayici.zip'); await w.click('.modal .go');
  await wait(async () => (await named('tarayici'))?.status === 'completed'); assert.ok(s.headers.some((h) => h.cookie === 'oturum=42' && h['if-range'] === undefined && !h['sec-fetch-mode'])); step('eklenti tarayıcı indirmesini çerezle devraldı');
  const media = await swk.evaluate(async () => Object.values(await chrome.storage.session.get()).flat()); assert.ok(media.some((m) => m.stream && m.url.endsWith('film.m3u8'))); step('eklenti sayfadaki akışı buldu');

  // Videonun üstündeki düğme ve kalite menüsü (gölge DOM kapalı: gerçek fare ve klavye ile)
  await p.goto(s.url + '/izle'); await p.waitForTimeout(600); await p.mouse.move(400, 200); await p.mouse.move(410, 210); await p.waitForTimeout(300); if (out) await p.screenshot({ path: path.join(out, '12-video-dugmesi.png') });
  const box = await p.evaluate(() => { const b = document.querySelector('video').getBoundingClientRect(); return [b.right - 60, b.top + 28]; }); await p.mouse.click(...box); await p.waitForTimeout(6000); if (out) await p.screenshot({ path: path.join(out, '13-video-menusu.png') });
  await p.keyboard.press('Enter'); const mv = await wait(async () => { const i = (await items()).find((x) => x.kind === 'media'); return i && ['completed', 'error'].includes(i.status) && i; }); assert.equal(mv.status, 'completed', JSON.stringify(mv.error)); assert.equal(mv.media.quality, '720'); step('videonun üstündeki menüden kalite seçip indirme');
  // Telefon sayfası: ayardan açılır, karekodun adresinden girilir
  await w.click('.rail [data-a=settings]'); await w.click('[data-p="Telefon"]'); await w.click('.sw:has([data-k=phoneOn])'); await w.waitForSelector('.qr > *'); await pic('14-telefon'); const info = await w.evaluate(() => lu.call('phoneInfo')); await w.keyboard.press('Escape');
  if (info.length) {
    const ph = await b.newPage(); await ph.setViewportSize({ width: 390, height: 780 }); await ph.goto(info[0].url); await ph.fill('#x', 'şuna bak ' + s.url + '/telefondan.zip'); s.delay = 300; await ph.click('button'); await ph.waitForSelector('#m:has-text("1 gönderildi")'); await ph.waitForSelector('li'); if (out) await ph.screenshot({ path: path.join(out, '15-telefon-sayfasi.png') }); s.delay = 0;
    await wait(async () => (await named('telefondan'))?.status === 'completed'); await w.evaluate(() => lu.call('phoneReset')); await ph.fill('#x', 'https://a.com/b.zip'); await ph.click('button'); await ph.waitForSelector('#m.e:has-text("Anahtar")'); await ph.close(); step('telefondan bağlantı gönderme ve anahtar yenileme');
  } else console.log('ATLANDI: telefon sayfası (bu makinenin yerel ağ adresi yok)');
  await w.evaluate((u) => lu.call('drop', u), s.url + '/v/film.m3u8?2'); await w.waitForSelector('.modal [name=q]', { timeout: 120000 }); await pic('6-video'); await w.click('.modal .go');
  const v = await wait(async () => { const i = (await items()).filter((x) => x.kind === 'media' && x.id !== mv.id)[0]; return i && ['completed', 'error'].includes(i.status) && i; }, 90000); assert.equal(v.status, 'completed', JSON.stringify(v.error));
  assert.match(execFileSync(probeBin, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', v.path]).toString(), /video[\s\S]*audio/); step('HLS video birleştirildi: ' + path.basename(v.path)); await b.close();
  }
  if (part === 'arayuz') {
  await w.click('.rail [data-a=settings]'); for (const [i, n] of ['Genel', 'İndirme', 'Kategoriler', 'Tarayıcı', 'Video', 'Ağ'].entries()) { await w.click(`[data-p="${n}"]`); await w.waitForTimeout(150); await pic('7-ayar-' + (i + 1)); } await w.keyboard.press('Escape');
  await w.click('.rail [data-a=stats]'); await pic('8-istatistik'); await w.keyboard.press('Escape'); await w.keyboard.press('Control+k'); await pic('9-palet'); await w.keyboard.press('Escape');
  await w.locator('.row').first().click({ button: 'right' }); await pic('10-menu'); await w.keyboard.press('Escape');
  await w.evaluate(() => lu.call('setSettings', { language: 'en' })); await w.waitForTimeout(900); await pic('11-en'); assert.equal(await w.locator('.bar .red').innerText(), 'New download'); step('dil değişimi');
  }
  assert.deepEqual(errs, []); step('arayüzde hata yok');
  await app.evaluate(({ app }) => app.quit()).catch(() => {}); s.close(); step('bitti'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
