'use strict';
// Görsel denetim: her ekranı üç pencere boyutunda ve iki dilde açar; taşma, kesik yazı,
// üst üste binen düğme, pencere dışına çıkan öğe ve düşük kontrast arar.
// Çalıştır: xvfb-run -a node test/gorsel.js tr|en [ekran görüntüsü klasörü]   (OLCEK=1.5: Windows'taki %150 ekran ölçeği, SEC='ayar|menu': yalnızca bu ekranlar)
const { _electron } = require('playwright'); const fs = require('fs'); const os = require('os'); const path = require('path');
const lang = process.argv[2] || 'tr', out = process.argv[3], scale = Number(process.env.OLCEK) || 1, port = 17948 + (lang === 'tr' ? 0 : 1) + Math.round(scale * 40);

function audit() {
  const bad = [], vis = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length;
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const rgb = (s) => { const m = s.match(/[\d.]+/g).map(Number); return m.length < 4 ? [...m, 1] : m; };
  const bgOf = (e) => { for (let n = e; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c[3] > 0.95) return c; } return [13, 11, 11, 1]; };
  const layer = document.querySelector('.menu') || document.querySelector('#layer')?.lastElementChild || document.querySelector('#app'), top = { querySelectorAll: (q) => [...layer.querySelectorAll(q), ...document.querySelectorAll('#toasts ' + q)] };
  const id = (e) => `${e.tagName.toLowerCase()}.${String(e.className?.baseVal ?? e.className)} "${(e.innerText || e.value || e.getAttribute('aria-label') || '').slice(0, 40).replace(/\n/g, ' ')}"`;
  const tepe = new Set(); // satır tepesinden ada olan uzaklık: durum değişince ad yerinden oynamasın
  for (const e of top.querySelectorAll('*')) {
    if (!vis(e) || e.closest('svg') || e.tagName === 'OPTION') continue;
    const s = getComputedStyle(e), r = e.getBoundingClientRect(), text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const scroller = (() => { for (let n = e.parentElement; n; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowY)) return n; return null; })();
    // Kaydırmalı ya da taşanı gizleyen kutu ezilip içeriği görünmez olmuş mu? (canlı içerik en az bir satır yüksekliğinde olmalı)
    if (/auto|scroll|hidden/.test(s.overflowY) && !e.matches('input,textarea,select,i') && e.innerText?.trim() && e.scrollHeight > 12 && e.clientHeight < Math.min(14, e.scrollHeight)) bad.push(`ezilmiş (${e.clientHeight}/${e.scrollHeight}): ` + id(e));
    if (e.tagName === 'BUTTON' && text) { const g = document.createRange(); g.selectNodeContents(e); const y = [...g.getClientRects()].map((q) => q.top + q.height / 2); if (Math.max(...y) - Math.min(...y) > 9) bad.push('düğme yazısı iki satıra bölünmüş: ' + id(e)); }
    // Sabit yazılar kesilmez: durum sütunu bitişik sütuna binmez, menüdeki hazır adların tamamı okunur.
    if (text && e.matches('.row .r')) { const g = document.createRange(); g.selectNodeContents(e); const w = g.getBoundingClientRect().width, yan = [...e.parentElement.children].slice([...e.parentElement.children].indexOf(e) + 1).find((n) => n.getClientRects().length); if (w > (s.overflowX === 'visible' ? yan.getBoundingClientRect().left - r.left : e.clientWidth) + 0.5) bad.push(`satırda yazı kesik (${Math.round(w)}): ` + id(e)); }
    if (e.matches('.g2,.g3')) { const n = e.matches('.g3') ? 3 : 2, k = [...e.children].map((f) => f.querySelector('input,select')?.getBoundingClientRect().top); for (let j = 0; j < k.length; j += n) { const y = k.slice(j, j + n).filter((x) => x !== undefined); if (Math.max(...y) - Math.min(...y) > 1) bad.push('yan yana kutular hizasız: ' + id(e)); } }
    if (e.matches('.det dd:first-of-type') && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)) bad.push('ayrıntıda durum kesik: ' + id(e));
    if (e.matches('input[placeholder]') && !e.value) { const g = document.createElement('canvas').getContext('2d'); g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; if (g.measureText(e.placeholder).width > parseFloat(getComputedStyle(e, '::placeholder').width) + 0.5) bad.push('kutu ipucu kesik: ' + e.placeholder); }
    if (e.matches('.nav[data-v]:not([data-v^="q:"]) span,.nav[data-a] span') && e.scrollWidth > e.clientWidth) bad.push('menü yazısı kesik: ' + id(e));
    if (e.matches('.row')) { const [ad, , alt] = e.children[1].children, son = e.children[3].innerText; if (son && vis(alt) && alt.innerText === son) bad.push(`durum iki kez yazılmış: ${son}`); tepe.add(Math.round(ad.getBoundingClientRect().top - r.top)); }
    if (e.matches('footer .sub') && e.scrollWidth > e.clientWidth + 1 && /\d/.test(e.innerText) && !/^\d/.test(e.innerText)) bad.push('sayı kesik yazının içinde kalmış: ' + id(e));
    if (e.matches('.det dd:last-child') && e.scrollWidth > e.clientWidth + 1 && r.right < e.parentElement.getBoundingClientRect().right - 40) bad.push('ayrıntıda yanı boşken kesik: ' + id(e));
    if (e.matches('.det dd') && e.clientWidth < 60) bad.push(`okunmayacak kadar dar (${e.clientWidth}): ` + id(e));
    if (r.width && (r.right > innerWidth + 1 || r.left < -1) ) bad.push('pencere dışında: ' + id(e));
    if (r.height && !scroller && (r.bottom > innerHeight + 1 || r.top < -1)) bad.push('pencere dışında (dikey): ' + id(e));
    if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth && !['INPUT', 'TEXTAREA', 'SELECT', 'CANVAS'].includes(e.tagName) && s.display !== 'inline' && s.textOverflow !== 'ellipsis' && !(e.matches('.sw input'))) bad.push('yatay taşma: ' + id(e));
    if (text) {
      const op = (() => { let o = 1; for (let n = e; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; })();
      const bg = bgOf(e), fg = rgb(s.color), a = fg[3] * op, mix = [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)), l1 = lum(mix), l2 = lum(bg), c = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (c < 4.4 && !e.closest(':disabled')) bad.push(`kontrast ${c.toFixed(2)}: ` + id(e));
    }
    if (e.matches('button,input,select,textarea') && !e.disabled && !e.closest('.sw,.days')) {
      const x = r.left + r.width / 2, y = r.top + r.height / 2; let gizli = false; // kaydırma alanlarının dışında kalan öğeler atlanır
      for (let n = e.parentElement; n; n = n.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(n).overflowY)) { const q = n.getBoundingClientRect(); if (y > q.bottom || y < q.top) gizli = true; }
      if (gizli) continue;
      const h = document.elementFromPoint(x, y); if (h && h !== e && !e.contains(h) && !h.contains(e)) bad.push(`örtülü: ${id(e)} ← ${id(h)}`);
      if (e.tagName === 'BUTTON' && !e.innerText.trim() && !e.getAttribute('aria-label')) bad.push('adsız düğme: ' + e.outerHTML.slice(0, 80));
    }
  }
  const sec = document.querySelectorAll('.row.sel'), alt = document.querySelector('.list')?.getBoundingClientRect().bottom; if (sec.length === 1 && sec[0].getBoundingClientRect().top < alt && sec[0].getBoundingClientRect().bottom > alt + 1) bad.push('seçili satır panelin arkasında kalmış: ' + id(sec[0]));
  const isik = [...document.querySelectorAll('.menu button')].filter((b) => rgb(getComputedStyle(b).backgroundColor)[3]); if (isik.length > 1) bad.push('menüde birden çok satır vurgulu: ' + isik.map((b) => b.innerText).join(', '));
  if (tepe.size > 1) bad.push(`ad satırdan satıra kayıyor (${[...tepe]} piksel)`);
  const head = [...document.querySelectorAll('.cols>*')], line = document.querySelector('.list .row'); // sütun başlıkları altındaki değerlerle aynı hizada mı?
  if (line && !document.querySelector('.back')) head.forEach((h, i) => { const c = line.children[i]; if (i && vis(h) && c && Math.abs(h.getBoundingClientRect().left - c.getBoundingClientRect().left) > 1) bad.push(`sütun kaymış (${h.innerText}): ${h.getBoundingClientRect().left} / ${c.getBoundingClientRect().left}`); });
  const kat = document.querySelectorAll('.cat.sub>*'), satir = document.querySelectorAll('.cat[data-c]:not(.sub)>*'); if (satir.length) kat.forEach((h, i) => { if (Math.abs(h.getBoundingClientRect().left - satir[i].getBoundingClientRect().left) > 1) bad.push(`kategori başlığı kaymış (${h.innerText})`); });
  // Küçült, büyüt, kapat düğmelerini işletim sistemi sayfanın üstüne çizer: oraya giren pencerenin köşesi, menünün ilk satırı görünmez (sayfa görüntüsünde de belli olmaz).
  const ctl = navigator.windowControlsOverlay?.visible && navigator.windowControlsOverlay.getTitlebarAreaRect();
  if (ctl) for (const e of document.querySelectorAll('.modal,.menu,.dropz,.toast')) { const r = e.getBoundingClientRect(); if (r.right > ctl.right && r.top < ctl.bottom) bad.push(`pencere düğmelerinin altında (${Math.round(r.top)} < ${ctl.bottom}): ` + id(e)); }
  const bar = [...document.querySelectorAll('.bar>*')].map((e) => e.getBoundingClientRect()); if (bar.some((r) => r.top >= bar[0].bottom)) bad.push('araç çubuğu alt satıra düştü');
  return [...new Set(bad)];
}

if (out) fs.mkdirSync(out, { recursive: true });
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-gorsel-')), data = path.join(root, 'veri'); fs.mkdirSync(data);
  const now = Date.now(), cats = ['video', 'music', 'documents', 'archives', 'programs', 'images', 'other'], items = [];
  const base = (n, o) => ({ id: 'i' + n, kind: 'http', url: `https://ornek.com/dosyalar/${n}`, name: `dosya-${n}.zip`, category: cats[n % 7], dir: '/tmp', queue: 'main', status: 'completed', size: 5e6 * (n + 1), downloaded: 5e6 * (n + 1), segments: [], headers: {}, mirrors: [], error: null, added: now, finished: now - n * 6e5, order: n, ...o });
  for (let n = 1; n <= 3000; n++) items.push(base(n));
  const G = 1073741824;
  items.push(base(3001, { name: 'Çok uzun adlı bir belgesel dizisinin birinci sezon yedinci bölümü – yönetmenin kurgusu, Türkçe altyazılı, 2160p HDR10+ Dolby Atmos sürümü (gözden geçirilmiş ikinci baskı).mkv', category: 'video', status: 'paused', size: 48.2 * G, downloaded: 21 * G, segments: [[0, 9, 6], [9, 20, 13], [20, 33, 25], [33, 48.2, 40]].map(([s, e, p]) => ({ s: s * G, e: e * G - 1, p: p * G })) }));
  items.push(base(3002, { name: 'supercalifragilistic_'.repeat(9) + '.iso', status: 'error', downloaded: 1e6, error: { code: 'http', status: 403, message: 'HTTP 403' } }));
  items.push(base(3003, { name: '日本語ファイル名 🎬 видео.mp4', status: 'error', error: { code: 'login', message: 'x' } }), base(3004, { name: '<img src=x onerror=alert(1)>.pdf', status: 'paused', size: -1, downloaded: 0 }));
  // Yarım kalmışı bulunan dosya: ekleme penceresi kaldığı yerden sürdürmeyi önerir.
  const half = 'yarim-kalan-' + 'cok-uzun-adli-'.repeat(8) + 'arsiv.zip', srv = require('http').createServer((q, r) => { r.writeHead(206, { 'Content-Type': 'application/zip', 'Content-Range': 'bytes 0-0/12000000', 'Content-Length': 1 }); r.end('x'); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  items.push(base(3005, { name: half, url: 'https://ornek.com/eski/' + half, status: 'paused', category: 'archives', size: 12e6, downloaded: 5e6, segments: [{ s: 0, e: 12e6 - 1, p: 5e6 }], headers: { Referer: 'https://ornek.com/sayfa' } }));
  const days = {}; for (let i = 0; i < 14; i++) { const d = new Date(now - i * 864e5); days[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`] = i % 5 === 3 ? 0 : (i * 7 % 11 + 1) * G; }
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ settings: { language: lang, bridgePort: port, clipboardWatch: false, phoneOn: true, phonePort: port + 2 }, items, stats: { days, total: 1.2e12, count: 3000, cats: { video: { n: 9, b: 8e11 }, archives: { n: 5, b: 3e11 }, other: { n: 1, b: 2e6 } } },
    queues: [{ id: 'main', name: 'Ana kuyruk', max: 0, active: true, schedule: { on: false, from: '02:00', to: '08:00', days: [1] } }, { id: 'g', name: 'Gece indirmeleri için çok uzun adlı kuyruk', max: 1, active: false, schedule: { on: true, from: '03:00', to: '03:01', days: [1] } }], projects: [{ id: 'p', url: 'https://ornek.com/cok/uzun/bir/sayfa/adresi/olsun/ki/tasma/denensin/arsiv/2026/index.html', depth: 1, filter: 'pdf', every: 24, last: now, seen: [], found: 12 }, { id: 'p2', url: 'https://ornek.com/x', depth: 0, filter: '', every: 1, last: now, seen: [], found: 0, error: 'dns' }, { id: 'p3', url: 'https://ornek.com/kaldirilan', depth: 0, filter: '', every: 24, last: now, seen: [], found: 3, error: { code: 'http', status: 404 } }], logins: [{ id: 'l', host: 'ornek.com', user: 'ali', pass: '' }] }));
  const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox', `--force-device-scale-factor=${scale}`], env: { ...process.env, LU_DATA: data, LU_DOWNLOADS: root } });
  const w = await app.firstWindow(); const errs = []; w.on('pageerror', (e) => errs.push('JS: ' + e.message)); w.on('console', (m) => m.type() === 'error' && errs.push('konsol: ' + m.text())); w.on('dialog', () => errs.push('XSS!'));
  await w.waitForSelector('.row'); let bad = 0, n = 0;
  await w.evaluate(() => { const t = Date.now(), G = 1073741824; for (const [id, o] of [['i3004', { status: 'queued', retryAt: t + 6e5, error: { code: 'network' } }], ['i3000', { phase: 'extracting' }], ['i2999', { phase: 'moving' }], ['i2998', { status: 'queued', behind: true, size: 7.3e8, downloaded: 2.1e8, error: { code: 'http', status: 403, message: 'HTTP 403' } }], ['i2997', { status: 'queued', queue: 'g', size: 4.6e9, downloaded: 2e9 }], ['i2996', { status: 'downloading', kind: 'torrent', phase: 'metadata', size: -1, downloaded: 0 }], ['i2995', { status: 'verifying' }], ['i2994', { status: 'downloading', kind: 'media', phase: 'merging' }], ['i2993', { status: 'paused', downloaded: 1e8 }], ['i2992', { status: 'queued', queue: 'g', downloaded: 0 }], ['i2991', { status: 'downloading', speed: 990 * 1048576, size: 990 * G, downloaded: 1e9 }]]) { const i = Object.assign(S.items.get(id), o); if (o.downloaded >= 0) i.seg = i.size > 0 ? [[0, i.downloaded / i.size / 2], [0.5, 0.5 + i.downloaded / i.size / 2]] : []; } });
  const S1 = { 'liste': async () => {}, 'durumlar': async () => { await w.evaluate(() => { document.querySelector('.list').scrollTop = 60 * 7; }); }, 'durumlar-alt': async () => { await w.evaluate(() => { document.querySelector('.list').scrollTop = 60 * 11; }); }, 'uyari': async () => { await w.evaluate(() => { toast('Bu bağlantı zaten listende.', { action: 'Yine de indir', run() {} }); toast('Dosya yazılamadı, klasör iznini kontrol et. '.repeat(3), { bad: true }); }); }, 'uyari-pencere': async () => { await w.click('.bar [data-a=add]'); await w.evaluate(() => toast('Bu bağlantı zaten listende.', { action: 'Yine de indir', run() {} })); }, 'secili': () => w.locator('.row').nth(3).click(), 'hatali': async () => { await w.click('[data-v=failed]'); await w.locator('.row').first().click(); }, 'bos-gorunum': () => w.click('[data-v=active]'),
    'ekle': async () => { await w.click('.bar [data-a=add]'); await w.fill('[name=links]', 'http://127.0.0.1:9/a.zip'); await w.waitForSelector('.st.bad'); await w.click('summary'); }, 'toplu': async () => { await w.click('.bar [data-a=add]'); await w.fill('[name=links]', 'http://127.0.0.1:9/uzun-dosya-adi-ornegi-[01-40].jpg'); await w.waitForSelector('.tbl label:nth-child(40)'); },
    'yenile': async () => { await w.click('[data-v=failed]'); await w.locator('.row:has-text("supercali") [data-r=renew]').click(); await w.fill('.modal [name=url]', 'http://127.0.0.1:9/a.zip'); await w.waitForSelector('.note.bad'); },
    'yenile-baska': async () => { await w.click('[data-v=waiting]'); await w.locator('.row:has-text("yarim-kalan")').click({ button: 'right' }); await w.locator('.menu button').filter({ hasText: /Yeni bağlantıyla|new link/ }).click(); await w.waitForTimeout(80); await w.evaluate(() => { document.querySelector('[name=url]').value = 'https://ornek.com/' + 'uzun/'.repeat(60); document.querySelector('.note').textContent = T('Dosya, indirme başlarken karşılaştırılır. Başka çıkarsa inen kısım korunur'); for (const k of ['.sep', '.fresh']) document.querySelector(k).hidden = false; document.querySelector('.modal .go').hidden = true; }); },
    'yenile-uygun': async () => { await w.click('[data-v=waiting]'); await w.locator('.row:has-text("yarim-kalan")').click({ button: 'right' }); await w.locator('.menu button').filter({ hasText: /Yeni bağlantıyla|new link/ }).click(); await w.waitForTimeout(80); await w.evaluate(() => { const g = document.querySelector('.modal .go'); g.disabled = false; }); },
    'ekle-iniyor': async () => { await w.click('.bar [data-a=add]'); await w.fill('[name=links]', `http://127.0.0.1:${srv.address().port}/yeni-dosya.zip`); await w.waitForSelector('.st:has-text("MB")'); await w.evaluate(() => { document.querySelector('.modal .st').textContent = `${fmtSize(48.2e9)} · ${T('parçalı indirme')} · ${fmtPct(100)} ${T('indi')}`; }); },
    'ekle-yarim': async () => { await w.click('.bar [data-a=add]'); await w.fill('[name=links]', `http://127.0.0.1:${srv.address().port}/${half}`); await w.waitForSelector('.half'); },
    'tarayici-araci': () => w.click('[data-a=grab]'), 'istatistik': () => w.click('[data-a=stats]'), 'kuyruk': () => w.click('[data-a=newq]'), 'palet': () => w.keyboard.press('Control+k'), 'menu': () => w.locator('.row').nth(1).click({ button: 'right' }), 'ozellik': async () => { await w.click('[data-v=waiting]'); await w.locator('.row').first().dblclick(); }, 'sil': async () => { await w.click('[data-v=waiting]'); await w.locator('.row:has-text("yarim-kalan")').click(); await w.keyboard.press('Delete'); await w.waitForSelector('.modal .go'); }, 'sil-uzun': async () => { await w.click('[data-v=failed]'); await w.locator('.row:has-text("supercali")').click(); await w.keyboard.press('Delete'); }, 'menu-kategori': async () => { await w.locator('.row').nth(8).click({ button: 'right' }); await w.locator('.menu button').filter({ hasText: /Kategoriye taşı|Move to category/ }).click(); }, 'digermenu': () => w.click('[data-a=more]'), 'menu-sagda': () => w.locator('.row').nth(3).click({ button: 'right', position: { x: innerW - 330, y: 30 } }), 'birak': () => w.evaluate(() => dispatchEvent(new DragEvent('dragover', { cancelable: true }))), 'bitince': () => w.click('.stat [data-a=done]') };
  // Video incelemesinin yanıtı ana süreçte sahtelenir: uzun başlık, çok kalite, çok dil.
  await app.evaluate(({ ipcMain }) => { const real = ipcMain._invokeHandlers.get('lu'); ipcMain.removeHandler('lu'); ipcMain.handle('lu', (e, n, a) => (n !== 'inspect' ? real(e, n, a) : /hata/.test(a[0].url) ? { error: { code: 'media', message: 'ERROR: [generic] Unable to download webpage: https://ornek.com/' + 'cok_uzun_adres_'.repeat(20) + ' (caused by timeout)' } } : { value: /liste/.test(a[0].url) ? { playlist: true, title: 'Oynatma listesi: bir üniversitenin açık ders kayıtları, güz ve bahar dönemi, soru çözümleriyle birlikte', entries: Array.from({ length: 40 }, (_, i) => ({ url: 'http://127.0.0.1:9/b' + i, title: `${i + 1}. bölüm: oldukça uzun adlı bir ders videosu, ikinci kısım ve soru çözümü`, duration: 3600 + i })) } : { playlist: false, list: 'http://127.0.0.1:9/liste.m3u8', title: 'Uzun başlıklı bir konser kaydı: açılış, ara ve kapanış bölümleriyle birlikte tamamı (4K, yeniden düzenlenmiş)', duration: 7512, uploader: 'Bir hayli uzun adlı yayıncı kanalı', thumbnail: '', heights: [2160, 1440, 1080, 720].map((height) => ({ height, size: height * 9e6 })), audioSize: 9e7, subtitles: ['tr', 'en', 'de', 'pt-BR', 'zh-Hans'] } })); });
  const film = async (u) => { await w.click('.bar [data-a=add]'); await w.fill('[name=links]', u); await w.waitForSelector('[name=subs]'); }; S1.video = () => film('http://127.0.0.1:9/a.m3u8'); S1['video-secenek'] = async () => { await film('http://127.0.0.1:9/a.m3u8'); await w.click('summary'); }; S1['video-liste'] = () => film('http://127.0.0.1:9/liste.m3u8'); S1['video-hata'] = async () => { await w.click('.bar [data-a=add]'); await w.fill('[name=links]', 'http://127.0.0.1:9/hata.m3u8'); await w.waitForSelector('.info .bad'); };
  S1['altyazi-satiri'] = async () => { await w.locator('.row').nth(4).click(); await w.evaluate(() => { const i = S.items.get([...S.sel][0]); i.subs = [{ lang: 'tr', auto: true }, { lang: 'en', bad: true }]; drawDetail(); }); };
  // En kalabalık alt çubuk: kota dolmuş ve başka gün bitiyor, sınır açık, bitince kapanacak.
  const dolu = (on) => w.evaluate((x) => { // yalnızca çizim değişir: arada gelen durum bilgisi denemeyi bozamaz
    const real = window.realStat ||= renderStat; window.renderStat = !x ? real : () => { const { meta, speed } = S; Object.assign(S, { speed: 990 * 1048576, meta: { ...meta, quotaUntil: Date.now() + 20 * 864e5, whenDone: 'shutdown', settings: { ...meta.settings, limitOn: true, limitKB: 10485760 } } }); real(); Object.assign(S, { meta, speed }); }; renderStat(); }, on); S1.cubuk = () => dolu(true);
  for (const p of ['Genel', 'İndirme', 'Kategoriler', 'Tarayıcı', 'Video', 'Telefon', 'Ağ']) S1['ayar-' + p] = async () => { await w.click('.rail [data-a=settings]'); await w.click(`[data-p="${p}"]`); if (p === 'Telefon') await w.waitForSelector('.qr > *'); };
  // Telefon sekmesi makinenin ağına göre değişmesin: tek adres, iki adres ve engel, ağ yok
  const ag = (...l) => app.evaluate((_e, x) => { process.mainModule.require('os').networkInterfaces = () => Object.fromEntries(x.map((address, i) => ['ag' + i, [{ family: 'IPv4', address, internal: false }]])); }, l), telefon = S1['ayar-Telefon']; S1['ayar-Telefon'] = async () => { await ag('192.168.1.24'); await telefon(); await w.waitForSelector('.qr img'); };
  S1['ayar-telefon-agsiz'] = async () => { await ag(); await telefon(); await w.waitForSelector('.qr > .steps'); };
  S1['ayar-telefon-duvar'] = async () => { // Windows güvenlik duvarı telefonu engelliyor
    await w.evaluate(() => { window.realCall ||= lu.call; lu.call = async (m, ...a) => (m === 'phoneWall' ? (await window.realCall('phoneInfo')).map((x) => x.ip) : window.realCall(m, ...a)); });
    try { await ag('192.168.1.24', '192.168.178.124'); await telefon(); await w.waitForSelector('.qr .fw'); } finally { await w.evaluate(() => { lu.call = window.realCall; }); }
  };
  // Yüksek ölçekte sanal ekran küçülür; yalnızca sığan boyutlar denenir.
  let innerW = 0; const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize);
  for (const [W, H] of [[760, 480], [860, 540], [1180, 760], [1720, 1000]].filter(([a, b]) => a <= area.width && b <= area.height)) {
    await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [W, H]); await w.waitForFunction((x) => Math.abs(innerWidth - x) < 3, W); innerW = W;
    for (const [name, open] of Object.entries(S1)) {
      if (process.env.SEC && !new RegExp(process.env.SEC).test(name)) continue;
      await w.click('[data-v=all]'); await open(); await w.waitForTimeout(120); const r = await w.evaluate(audit); n++;
      if (r.length) { bad += r.length; console.log(`✗ ${lang} ${W}x${H} ${name}\n   ` + r.slice(0, 8).join('\n   ')); }
      if (out) await w.screenshot({ path: path.join(out, `${lang}-${W}-${name}.png`) });
      for (let k = 0; k < 4 && await w.evaluate(() => !!document.querySelector('.menu,#layer>*')); k++) await w.keyboard.press('Escape');
      await w.keyboard.press('Escape'); await w.evaluate(() => { document.querySelector('#toasts').replaceChildren(); dispatchEvent(new Event('dragleave')); }); if (name === 'cubuk') await dolu(false);
    }
  }
  // Akıcılık: 3000 satırda hızlı kaydırma
  await w.click('[data-v=all]'); const ms = await w.evaluate(async () => { const l = document.querySelector('.list'); let worst = 0; for (let i = 0; i < 60; i++) { const t = performance.now(); l.scrollTop = Math.random() * l.scrollHeight; drawRows(); worst = Math.max(worst, performance.now() - t); await new Promise(requestAnimationFrame); } return worst; });
  console.log(`3000 satırda en yavaş kare: ${ms.toFixed(1)} ms, çizilen satır: ${await w.locator('.row').count()}`); if (ms > 60) { bad++; console.log('✗ kaydırma yavaş'); }
  for (const e of errs) { if (/127\.0\.0\.1:9/.test(e)) continue; bad++; console.log('✗ ' + e); }
  console.log(`${lang} %${scale * 100}: ${n} ekran denetlendi, ${bad} sorun`); await app.evaluate(({ app }) => app.quit()).catch(() => {}); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
