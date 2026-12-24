'use strict';
// kapanma.js'in ve video.js'in çocuğu: bir işi yaparken N'inci dosya işleminden hemen önce kendini öldürür; N=0 ise öldürmez, işlem sayısını yazar (YAZ=1: işlemlerin adını da).
// "devam" işi aynı klasörü yeniden açar, her şey bitince sonucu yazar; N verilirse toparlanırken o da ölür. ELEKTRIK=1: önce, diske işlenmemiş yerleri sıfırlar. ACILIS=k: bilgisayar k. kez yeniden açılmış görünür. N, ad+x biçiminde de verilir: adı uyan ilk işlemden x sonraki (0: kendisi).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const [is, kok, url, n] = process.argv.slice(2), K = (p) => path.basename(String(p)), { writeSync, writeFileSync, renameSync } = fs;
let [, isaret, uzak] = /^(.+)\+(\d+)$/.exec(n) || [], N = isaret ? -1 : Number(n);
const kirli = new Map(), kirlet = (p, bas, son) => { p = String(p); if (!kirli.has(p)) kirli.set(p, []); kirli.get(p).push([bas, son]); }; // dosya -> diske işlenmemiş aralıklar
const silindi = (a) => { for (const k of [...kirli.keys()]) if (k === String(a) || k.startsWith(a + path.sep)) kirli.delete(k); }, tasindi = (a, b) => { for (const [k, v] of [...kirli]) if (k === String(a) || k.startsWith(a + path.sep)) { kirli.delete(k); kirli.set(b + k.slice(String(a).length), v); } };
const no = (st) => { try { return st().ino; } catch { return -1; } }, uyu = (ms) => new Promise((r) => setTimeout(r, ms));
// YAVASDISK=ms: diske işleme bu kadar sürer, tam ortasında da ölünebilir
const yavas = async (p) => { const ms = Number(process.env.YAVASDISK); if (ms) { await uyu(ms); say('diske işlenirken ' + K(p)); } };

const acik = os.uptime; if (process.env.ACILIS) os.uptime = () => acik() - 5000 * Number(process.env.ACILIS);
if (is === 'devam' && process.env.ELEKTRIK) {
  for (const [p, l] of JSON.parse(fs.readFileSync(path.join(kok, 'kirli.json'), 'utf8'))) {
    let st; try { st = fs.statSync(p); } catch { continue; }
    const h = fs.openSync(p, 'r+'); for (const [a, b] of l) { const son = Math.min(b ?? st.size, st.size); if (son > a) fs.writeSync(h, Buffer.alloc(son - a), 0, son - a, a); }
    fs.closeSync(h); fs.utimesSync(p, st.atimeMs / 1000, st.mtimeMs / 1000);
  }
}
else if (is === 'devam') try { for (const [p, l] of JSON.parse(fs.readFileSync(path.join(kok, 'kirli.json'), 'utf8'))) kirli.set(p, l); } catch {} // yalnızca program kapanmıştı: diske işlenmemiş yerler hâlâ bellekte
let k = 0; const say = (ad) => { if (process.env.YAZ) writeSync(2, `${k + 1}. ${ad}\n`); k++; if (isaret && new RegExp(isaret).test(ad)) { N = k + Number(uzak); isaret = ''; } if (k !== N) return; writeFileSync(path.join(kok, 'kirli.json'), JSON.stringify([...kirli])); writeSync(2, `${k}. ${ad}`); process.kill(process.pid, 'SIGKILL'); for (;;); };
if (is !== 'devam' || N) {
  for (const f of ['writeFile', 'rename', 'rm', 'unlink', 'mkdir', 'truncate', 'copyFile', 'cp', 'rmdir', 'appendFile']) {
    const asil = fs.promises[f]; fs.promises[f] = function (...a) { say(`${f} ${K(a[0])}`); const p = asil.apply(this, a); return f === 'rename' ? p.then((x) => { tasindi(a[0], a[1]); return x; }) : f === 'rm' || f === 'unlink' ? p.then((x) => { silindi(a[0]); return x; }) : f === 'cp' || (f === 'writeFile' && !(a[2] || {}).flush) ? p.then((x) => { kirlet(f === 'cp' ? a[1] : a[0], 0); return x; }) : p; };
  }
  for (const f of ['writeFileSync', 'renameSync', 'rmSync', 'unlinkSync', 'mkdirSync', 'truncateSync', 'copyFileSync', 'appendFileSync']) { const asil = fs[f]; fs[f] = function (...a) { say(`${f} ${K(a[0])}`); const x = asil.apply(this, a); if (f === 'renameSync') tasindi(a[0], a[1]); if (/^(rm|unlink)Sync$/.test(f)) silindi(a[0]); return x; }; }
  const ac = fs.promises.open; fs.promises.open = async function (p, kip, ...r) {
    if (kip && kip !== 'r') say(`open ${kip} ${K(p)}`); const h = await ac.call(this, p, kip, ...r);
    for (const f of ['write', 'writev', 'truncate', 'datasync', 'sync']) { const asil = h[f]; h[f] = function (...a) {
      say(`${f} ${K(p)}`); if (f === 'write') kirlet(p, a[3] ?? 0, (a[3] ?? 0) + (a[2] ?? a[0].length)); if (f === 'writev') kirlet(p, a[1] ?? 0, (a[1] ?? 0) + a[0].reduce((x, b) => x + b.length, 0));
      return /sync/.test(f) ? yavas(p).then(() => asil.apply(h, a)).then((x) => { const i = no(() => fs.fstatSync(h.fd)); for (const [y] of kirli) if (no(() => fs.statSync(y)) === i) kirli.delete(y); return x; }) : asil.apply(h, a);
    }; } return h;
  };
  // Torrent kütüphanesi dosyaları eski usulle açıp yazar
  const adlar = new Map(), eskiAc = fs.open, eskiYaz = fs.write;
  fs.open = function (p, ...r) { const son = r.pop(); return eskiAc.call(this, p, ...r, (e, fd) => { if (!e) adlar.set(fd, p); son(e, fd); }); };
  fs.write = function (fd, ...r) { const p = adlar.get(fd); if (p) { say('yaz ' + K(p)); kirlet(p, r[3] ?? 0, (r[3] ?? 0) + (r[2] ?? r[0].length)); } return eskiYaz.call(this, fd, ...r); };
  const akis = fs.createWriteStream; fs.createWriteStream = function (p, ...r) { say('akış ' + K(p)); const x = akis.call(this, p, ...r); x.on('close', () => kirlet(p, 0)); return x; };
}

const { Manager } = require('../../src/core/manager');
const m = new Manager({ dataDir: path.join(kok, 'veri'), downloadsDir: kok, crypt: { encrypt: (s) => Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s, 'base64').toString() } });
const bekle = async () => { const t0 = Date.now(); await uyu(20); while (m.tasks.size || m.turns.size || m.settling.size || [...m.items.values()].some((i) => i.phase || !['completed', 'error', 'paused'].includes(i.status))) { if (Date.now() - t0 > 40000) throw new Error('bitmedi: ' + JSON.stringify([...m.items.values()].map((i) => [i.name, i.status, i.phase, i.error]))); await uyu(5); } };
const ekle = (o) => { const id = m.add(o); m.save(); return id; }, SRT = { text: 'WEBVTT\n\n00:01.000 --> 00:02.000\nMerhaba dünya nasılsın bugün\n', lang: 'tr' };
const isler = {
  devam: async () => { await uyu(60); await bekle(); },
  tek: async () => { ekle({ url: url + '/tek.bin' }); await bekle(); },
  cok: async () => { m.addMany(Array.from({ length: 40 }, (_, i) => ({ url: `${url}/k/dosya-${i}.pdf` }))); m.save(); await bekle(); },
  torrent: async () => { ekle({ url: url + '/t.torrent' }); await bekle(); },
  arsiv: async () => { m.setSettings({ extractZip: true }); ekle({ url: url + '/arsiv.zip' }); await bekle(); },
  altyazi: async () => { m.setSettings({ subs: true, subLang: 'tr' }); const id = ekle({ url: url + '/film.mp4', tracks: [SRT] }); await bekle(); m.save(); await m.update(id, { category: 'other' }); await m.rename(id, 'yeni film.mp4'); await uyu(30); },
  disk: async () => { m.setCategories([...m.categories, { id: 'disk', name: 'Öteki disk', dir: process.env.DISK, exts: [], hosts: [] }]); const id = ekle({ url: url + '/tek.bin' }); await bekle(); m.save(); await m.update(id, { category: 'disk' }); await bekle(); },
  durdur: async () => { const id = ekle({ url: url + '/yavas.bin' }); await uyu(400); m.pause(id); await uyu(150); m.resume(id); await bekle(); },
  video: async () => { m.setSettings({ subs: true, subLang: 'tr' }); ekle({ url: url + '/ana.m3u8', media: { quality: '360' }, name: 'Film', keepName: true }); await bekle(); },
  esitle: async () => { // sunucuda değişen dosya eskisinin yerine iniyor, o sırada kategorisi de değişiyor
    const u = `${url}/e/${process.pid}`, id = ekle({ url: u + '/tek.pdf' }); await bekle(); await m.update(id, { syncHours: 1 }); m.save(); await fetch(u + '/degis');
    await m.checkSync(Date.now() + 72e5); await uyu(30); await m.update(id, { category: 'other' }); await bekle(); },
  canli: async () => { ekle({ url: url + '/canli.m3u8', media: { quality: 'best' }, name: 'Maç', keepName: true }); await uyu(300); await bekle(); },
  yeniden: async () => { const id = ekle({ url: url + '/tek.bin' }); await bekle(); m.save(); m.redownload(id); await bekle(); },
};
(async () => {
  if (is !== 'devam') m.setSettings({ connections: 4, autoConnections: false });
  await isler[is](); await m.close(); if (is !== 'devam') { writeSync(1, String(k)); process.exit(0); }
  const files = [], oz = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'), gez = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (!e.isDirectory()) files.push([p, oz(p)]); else { if (p.endsWith('.lupart')) files.push([p, 'klasör']); gez(p); } } };
  for (const d of [path.join(kok, 'Lu Downloader'), process.env.DISK]) if (d && fs.existsSync(d)) gez(d);
  writeSync(1, JSON.stringify({ files, veri: fs.readdirSync(path.join(kok, 'veri')).sort(), items: [...m.items.values()].map((i) => ({ name: i.name, status: i.status, error: i.error, path: i.path, extras: i.extras || [], extracted: i.extracted || null })) })); process.exit(0);
})().catch((e) => { writeSync(2, 'HATA ' + e.stack); process.exit(3); });
