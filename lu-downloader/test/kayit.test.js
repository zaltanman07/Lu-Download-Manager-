'use strict';
// Kayıt dosyası (state.json) rastgele bozulur: uygulama yine açılmalı, listelemeli, kaydetmeli, yeni dosya indirebilmeli.
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { server, manager, settle, DATA } = require('./helpers');
const SACMA = [null, '', 'x', 0, -1, 1e300, true, false, [], {}, [null], { a: 1 }, 'a'.repeat(5000), '../../etc', '\u0000', 1.5, '12', { length: 5 }, '__proto__', 'https://x.y/z', ['a', 1, null]];
test('bozulmuş kayıtla da açılıyor, kaydediyor ve indiriyor', async () => {
  let n = 7; const rnd = () => (n = (n * 1103515245 + 12345) % 2147483648) / 2147483648, sec = (a) => a[Math.floor(rnd() * a.length)];
  const boz = (o) => { for (let k = 1 + Math.floor(rnd() * 6); k--;) for (let p = o, d = 0; d < 6; d++) { const key = p && typeof p === 'object' && Object.keys(p).length ? sec(Object.keys(p)) : null; if (key === null) break; if (rnd() < 0.35 || !p[key] || typeof p[key] !== 'object') { if (rnd() < 0.2) delete p[key]; else p[key] = sec(SACMA); break; } p = p[key]; } return o; };
  const s = await server({ data: DATA.subarray(0, 300000) }), m = manager({}), u = (y) => s.url + y; await settle(m, m.add({ url: u('/bir.zip'), headers: { Referer: 'https://a.b/' } }));
  for (const x of [{ url: u('/iki.bin'), checksum: 'sha256:' + 'a'.repeat(64), mirrors: [u('/ayna')] }, { url: 'magnet:?xt=urn:btih:' + 'a'.repeat(40) }, { url: 'https://v.w/video', kind: 'media', media: { quality: '720' } }, { url: 'ftp://f.g/h.iso' }]) m.pause(m.add(x)); m.saveProject({ url: u('/liste'), every: 24 }); await m.close();
  const tam = JSON.parse(fs.readFileSync(m.file, 'utf8')), z = tam.items[0]; Object.assign(z, { unsure: { from: z.path + '.lupart', segments: [{ s: 0, p: 100, e: z.size - 1 }], downloaded: 100, over: false }, unpackTo: z.path.slice(0, -4), extracted: z.path.slice(0, -4) }); tam.notes = [4, 2];
  const ana = JSON.stringify(tam), dene = async (st, indir) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-')); fs.mkdirSync(d + '/data'); fs.writeFileSync(d + '/data/state.json', st);
    try { const x = manager({}, d); JSON.stringify([...x.items.values()]); x.pauseAll(); x.save(); if (indir) { x.setSettings({ maxConcurrent: 5, limitOn: false, quota: { on: false }, speedSchedule: { on: false } }); const it = await settle(x, x.add({ url: u('/yeni.zip') })); assert.equal(it.status, 'completed'); } await x.close(); } catch (e) { e.message += '\nkayıt: ' + st; throw e; } finally { fs.rmSync(d, { recursive: true, force: true }); }
  };
  const tur = JSON.parse(ana); Object.defineProperty(tur.items[0], 'kind', { value: '__proto__', enumerable: true }); await dene(JSON.stringify(tur), true);
  for (let i = 0; i < 300; i++) { const st = JSON.parse(ana); if (i % 2) st.boot = 1; await dene(JSON.stringify(boz(st)), i % 30 === 0); } s.close();
});

test('olağan indirme klasörü kayda yazılmıyor: başka bilgisayarda ya da İndirilenler taşınınca oradaki kullanılıyor, seçilen klasör aynen kalıyor', async () => {
  const { Manager } = require('../src/core/manager'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-')), ac = (user) => new Manager({ dataDir: path.join(root, 'veri'), downloadsDir: path.join(root, user) }), saved = (m) => JSON.parse(fs.readFileSync(m.file)).settings.baseDir;
  let m = ac('ali'); assert.equal(m.settings.baseDir, path.join(root, 'ali', 'Lu Downloader')); m.setSettings({ retries: 3 }); m.save(); assert.equal(saved(m), ''); await m.close();
  m = ac('veli'); assert.deepEqual([m.settings.baseDir, m.settings.retries], [path.join(root, 'veli', 'Lu Downloader'), 3]); assert.equal(m.dirFor('programs', 'http://a.b/c.exe'), path.join(root, 'veli', 'Lu Downloader', 'Programlar'));
  m.setSettings({ baseDir: path.join(root, 'benim') }); await m.close(); assert.equal(saved(m), path.join(root, 'benim')); m = ac('ali'); assert.equal(m.settings.baseDir, path.join(root, 'benim')); await m.close();
});
