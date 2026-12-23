'use strict';
// Maymun denemesi: gerçek uygulamada rastgele tıklar, yazar, tuşa basar, pencereyi boyutlandırır. Hata, "undefined" yazısı, taşma ya da donma arar;
// sonunda uygulama toparlanıp dosya indirebilmeli, hemen kapanmalı, aynı listeyle açılmalıdır. Aynı tohum benzer adımları üretir.
// Çalıştır: xvfb-run -a node test/maymun.js [tohum] [saniye] [tr|en]
const { _electron } = require('playwright'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { server, sha, DATA } = require('./helpers');
const [seed = 1, seconds = 35, lang = 'tr'] = process.argv.slice(2); let k = +seed; const R = () => (k = (k * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, pick = (a) => a[Math.floor(R() * a.length)], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-maymun-')), data = path.join(root, 'veri'); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ settings: { bridgePort: 18300 + (seed % 90) * 3, language: lang } }));
const env = { ...process.env, LU_DATA: data, LU_DOWNLOADS: path.join(root, 'inen') }, steps = [], bad = new Map();
const fail = (key, more = '') => { if (!bad.has(key)) { bad.set(key, 1); console.log(`✗ ${key}\n    ${String(more).slice(0, 900)}\n    son adımlar: ${steps.slice(-9).join(' → ')}`); } };

async function open() {
  const app = await _electron.launch({ executablePath: process.env.LU_EXE || require('electron'), args: [...(process.env.LU_EXE ? [] : [path.join(__dirname, '..')]), '--no-sandbox'], env }), proc = app.process(); let w = await app.firstWindow();
  for (let i = 0; i < 100; i++) { let f; for (const x of app.windows()) if (await x.evaluate(() => !!document.querySelector('.rail')).catch(() => 0)) f = x; if (f) { w = f; break; } await sleep(100); } // mini pencere önce açılmış olabilir
  w.setDefaultTimeout(5000); w.on('pageerror', (e) => fail('JS: ' + e.message, e.stack)); w.on('console', (m) => m.type() === 'error' && fail('konsol: ' + m.text().slice(0, 120), m.text())); w.on('crash', () => fail('pencere çöktü')); w.on('dialog', () => fail('yazılan metin kod olarak çalıştı'));
  await app.evaluate(({ dialog, shell }) => { // işletim sisteminin pencereleri açılmaz
    globalThis.errs = []; process.on('uncaughtException', (e) => globalThis.errs.push(String(e.stack))); process.on('unhandledRejection', (e) => globalThis.errs.push(String((e && e.stack) || e)));
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); dialog.showSaveDialog = async () => ({ canceled: true }); shell.openPath = async () => ''; shell.showItemInFolder = () => {}; shell.openExternal = async () => {};
  });
  return { app, w, proc };
}
/** En üstteki pencerede ya da menüde, gerçekten tıklanabilen rastgele bir öğe. */
const target = ([a, b]) => {
  const top = document.querySelector('.menu') || [...document.querySelectorAll('#layer>*')].pop() || document.body;
  const L = [...top.querySelectorAll('button,.row,.sw,select,input,textarea,summary,a[href],.cols>*,label,h3')].filter((x) => { const r = x.getBoundingClientRect(); if (r.width < 3 || r.height < 3 || r.x < 0 || r.y < 0 || r.right > innerWidth || r.bottom > innerHeight) return false; const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return t && (x.contains(t) || t.contains(x)); });
  if (!L.length) return null; const x = L[Math.floor(a * L.length)], r = x.getBoundingClientRect();
  return { x: r.x + r.width * (0.2 + b * 0.6), y: r.y + r.height * (0.3 + b * 0.4), name: `${x.tagName.toLowerCase()} "${(x.innerText || x.title || x.name || '').trim().slice(0, 40).replace(/\n/g, ' ')}"`, options: x.tagName === 'SELECT' && [...x.options].map((o) => o.value) };
};
const type = (sel, v) => { const el = sel ? document.elementFromPoint(...sel) : document.activeElement; if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || ['checkbox', 'radio'].includes(el.type)) return; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const wrong = () => {
  const t = document.body.innerText, out = []; for (const x of ['undefined', '[object', 'NaN', 'Infinity']) if (t.includes(x)) out.push([`ekranda "${x}"`, t.slice(Math.max(0, t.indexOf(x) - 60), t.indexOf(x) + 40)]);
  if (document.scrollingElement.scrollWidth > innerWidth + 1) out.push(['yatay taşma', `${document.scrollingElement.scrollWidth} > ${innerWidth}`]);
  if (document.querySelectorAll('#layer>*').length > 3 || document.querySelectorAll('.menu').length > 1) out.push(['üst üste pencere ya da menü', '']);
  const m = document.querySelector('.menu'), o = document.activeElement; if (m && !m.contains(o)) out.push(['odak açık menünün dışında', `${o?.tagName} ${o?.className} ${o?.name || ''} | ${m.innerText.replace(/\n/g, ' ')}`]); return out;
};

(async () => {
  const s = await server({ delay: 25, chunk: 20000, route: (q, r) => { const x = /yok/.test(q.url) ? 404 : /ret/.test(q.url) ? 403 : /sayfa/.test(q.url) ? 200 : 0; if (x) { r.writeHead(x, { 'Content-Type': 'text/html' }); r.end('<a href="/1.zip">a</a><a href="/2.pdf">b</a>'); } return !!x; } });
  let { app, w, proc } = await open(), n = 0, no = 0, seen = 0; const t0 = Date.now(), sizes = [[760, 480], [860, 600], [1180, 820], [1500, 1000]];
  const link = () => `${s.url}/${pick(['film.mkv', 'arsiv.zip', 'ödev (son).pdf', 'yok.zip', 'ret.rar', 'sayfa', 'müzik.mp3', 'foto[01-12].jpg', 'x'])}${R() < 0.7 ? '?' + no++ : ''}`;
  const junk = ['', ' ', '0', '-5', '99999999999', 'abc', '🎬 çğü', '<img src=x onerror=alert(1)>', '../../x', 'CON', 'a'.repeat(400), '%', '"', '23:59', '12', 'magnet:?xt=urn:btih:' + 'a'.repeat(40), 'https://', 'ftp://127.0.0.1:9/a.zip'];
  const text = () => (R() < 0.6 ? link() : R() < 0.4 ? Array.from({ length: 1 + Math.floor(R() * 5) }, link).join('\n') : pick(junk));
  const keys = ['Escape', 'Escape', 'Enter', 'Tab', 'Shift+Tab', 'ArrowDown', 'ArrowUp', 'Space', 'Delete', 'Control+a', 'Control+n', 'Control+n', 'Control+k', 'Control+f', 'Control+v', 'Control+Shift+V', 'F2', 'Home', 'End', 'PageDown', 'Control+c', 'Backspace', 'Shift+Delete', 'Shift+F10'];
  while (Date.now() - t0 < seconds * 1000) {
    const z = R(); n++;
    try {
      if (z < 0.55) {
        const e = await w.evaluate(target, [R(), R()]); if (!e || /kapat"$|uyku|bilgisayar|"quit|sleep|shut|araçları|download tools/i.test(e.name)) continue; steps.push(e.name);
        if (e.options) await w.evaluate(([f, a, v]) => new Function('return ' + f)()(a, v), [type.toString(), [e.x, e.y], pick(e.options)]);
        else { const mod = R() < 0.12 && pick(['Control', 'Shift']); if (mod) await w.keyboard.down(mod); await w.mouse.click(e.x, e.y, { button: R() < 0.15 ? 'right' : 'left', clickCount: R() < 0.08 ? 2 : 1 }); if (mod) await w.keyboard.up(mod); }
      } else if (z < 0.72) { const v = text(); steps.push('yaz ' + v.slice(0, 30).replace(/\n/g, '⏎')); await w.evaluate(([f, v]) => new Function('return ' + f)()(null, v), [type.toString(), v]); }
      else if (z < 0.93) { const key = pick(keys); steps.push(key); await w.keyboard.press(key); }
      else if (z < 0.96) { const b = pick(sizes); steps.push('boyut ' + b); await app.evaluate(({ BrowserWindow }, b) => { for (const x of BrowserWindow.getAllWindows()) if (x.isResizable()) x.setSize(...b); }, b); }
      else { steps.push('kopyala'); await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text()); }
    } catch (e) { if (proc.exitCode !== null || w.isClosed()) { fail('uygulama kapandı', e.message); break; } fail('adım yapılamadı: ' + String(e.message).split('\n')[0].slice(0, 90)); }
    if (Date.now() - seen < 400) continue; seen = Date.now();
    await w.evaluate(() => lu.call('setWhenDone', 'none')).catch(() => {}); // rastgele "bitince bilgisayarı kapat" seçilmiş olabilir
    for (const [a, b] of await w.evaluate(wrong).catch(() => [])) fail(a, b); for (const e of await app.evaluate(() => globalThis.errs.splice(0)).catch(() => [])) fail('ana süreç: ' + e.split('\n')[0], e);
  }
  try {
    const layer = () => w.evaluate(() => (document.querySelector('.menu,#layer>*') || {}).innerText); for (let i = 0; i < 12 && (await layer()) !== undefined; i++) { await w.keyboard.press('Escape'); await sleep(40); }
    if ((await layer()) !== undefined) fail('kapanmayan pencere', await layer());
    const call = (...a) => w.evaluate((x) => lu.call(...x), a), list = () => w.evaluate(() => [...S.items.values()].map((i) => [i.id, i.status, i.name, i.category].join(' ')).sort()); s.delay = 0; s.chunk = 65536;
    await call('pauseAll'); await call('setSettings', { proxy: '', limitOn: false, speedSchedule: { on: false }, quota: { on: false }, maxConcurrent: 4, retries: 3 }); for (const q of (await call('meta')).queues) await call('setQueueActive', q.id, true);
    const id = await call('add', { url: s.url + '/son.zip?bitti' }), t = Date.now(); let i; do { await sleep(80); i = await w.evaluate((id) => { const { status, error, path } = S.items.get(id) || {}; return { status, error, path }; }, id); } while (!['completed', 'error'].includes(i.status) && Date.now() - t < 20000);
    if (i.status !== 'completed') fail('sondaki indirme bitmedi', JSON.stringify(i)); else if (sha(fs.readFileSync(i.path)) !== sha(DATA)) fail('sondaki dosya bozuk', i.path);
    await sleep(900); const seenList = await list(), real = (await call('snapshot')).items.map((i) => [i.id, i.status, i.name, i.category].join(' ')).sort(); if (seenList.join() !== real.join()) fail('listede görünen ile gerçek farklı', JSON.stringify([seenList.filter((x) => !real.includes(x)).slice(0, 3), real.filter((x) => !seenList.includes(x)).slice(0, 3)]));
    const quit = async () => { const a = Date.now(), gone = new Promise((r) => proc.once('exit', r)); app.evaluate(({ app: x }) => x.quit()).catch(() => {}); await Promise.race([gone, sleep(12000)]); if (proc.exitCode === null) fail('12 saniyede kapanmadı'); return Date.now() - a; };
    const ms = await quit(); ({ app, w, proc } = await open()); await sleep(400); const after = (await list()).length; if (after !== real.length) fail('yeniden açılınca liste farklı', `${after} / ${real.length}`); await quit(); console.log(`       kapanış ${ms} ms, listede ${after} öğe`);
  } catch (e) { fail('toparlanamadı', e.stack); }
  console.log(`maymun ${seed} ${lang}: ${n} adım, ${bad.size} sorun`); try { proc.kill(); } catch {} s.close(); try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); } catch {} process.exit(bad.size ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(2); });
