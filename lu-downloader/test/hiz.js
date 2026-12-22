'use strict';
// Hız zaman çizelgesi: indirmenin hangi adımı ne kadar sürüyor? node test/hiz.js ag|disk|profil [URL] [kez] [bağlantı]
// ag: gerçek adresten indirme; disk: ön ayırma ve uzak konuma yazma (NTFS aradaki boşluğu sıfırlar); profil: işlemciyi en çok neyin yorduğu
const fs = require('fs'), os = require('os'), path = require('path'), dns = require('dns'), { execFileSync } = require('child_process');
const [part = 'ag', url, kez = 5, conn = 0] = process.argv.slice(2), med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const ms = (t) => +(performance.now() - t).toFixed(1);

/** Bir indirmenin adımlarını milisaniye olarak döndürür. */
async function trace(url, conn) {
  const { manager, until } = require('./helpers');
  const m = manager(conn ? { connections: conn } : {}), at = {}, t0 = performance.now(), c0 = process.cpuUsage(), id = m.add({ url }), it = m.items.get(id), t = m.tasks.get(id); let peak = 0;
  const wrap = (name, f) => { const old = t[name]; t[name] = function (...a) { return f(() => old.apply(this, a)); }; };
  wrap('pool', (go) => { at.ilkYanit = ms(t0); return go(); }); wrap('allocate', async (go) => { const x = performance.now(); await go(); at.yerAyirma = ms(x); });
  const k = setInterval(() => { const n = [...t.workers].filter((w) => w.open).length; if (n > peak) { peak = n; at.sonBaglanti = ms(t0); } for (const p of [10, 50, 90, 100]) if (!at['%' + p] && it.size > 0 && it.downloaded >= it.size * p / 100) at['%' + p] = ms(t0); }, 2);
  await until(() => ['completed', 'error'].includes(it.status), 120000); clearInterval(k); at.bitti = ms(t0); const c = process.cpuUsage(c0); if (it.error) console.log(it.error);
  await m.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); return { ...at, bağlantı: peak, işlemci: Math.round((c.user + c.system) / 1000), MB: +(it.size / 2 ** 20).toFixed(1) };
}
const parts = {
  async ag() {
    const h = new URL(url).hostname, t = performance.now(); await Promise.all(Array.from({ length: 16 }, () => dns.promises.lookup(h))); console.log(`16 DNS sorgusu ${ms(t)} ms`); const T = [];
    for (let i = 0; i < +kez; i++) { const r = await trace(url, +conn); T.push(r.bitti); console.log(JSON.stringify(r)); } console.log(`${h} ${conn || 'otomatik'} bağlantı: ortanca ${med(T)} ms`);
  },
  /** NTFS: uzak konuma ilk yazma aradaki boşluğu sıfırlar. Seyrek dosya bunu önler; bedeli (parçalanma, işaretin kaldırılması, yetki) burada ölçülür. */
  async disk(dir = os.tmpdir()) {
    const d = fs.mkdtempSync(path.join(dir, 'lu-disk-')), f = path.join(d, 'a.bin'), MB = 2 ** 20, win = process.platform === 'win32';
    const run = (...a) => { try { return execFileSync('fsutil', a, { windowsHide: true }).toString().trim(); } catch (e) { return 'HATA ' + String(e.stdout || e.message).trim().slice(0, 200); } };
    const flag = (on) => run('sparse', 'setflag', f, on ? '1' : '0'), extents = () => (run('file', 'queryExtents', f).match(/VCN/g) || []).length;
    const open = async (size) => { const fh = await fs.promises.open(f, 'w+'); await fh.truncate(size); return fh; }, b = Buffer.alloc(MB, 7), out = [];
    for (const gap of [1, 4, 16, 64, 256]) { const fh = await open((gap + 1) * MB), t = performance.now(); await fh.write(b, 0, 65536, gap * MB); out.push(`${gap} MB: ${ms(t)}`); await fh.close(); fs.rmSync(f); }
    console.log('boşluk atlayarak ilk yazma (ms)', out.join(', '));
    for (const order of win ? ['düz', 'ayır+seyrek', 'seyrek+ayır'] : ['düz']) for (const w of [16384, 65536, MB]) {
      const size = 256 * MB, N = 16, o = {}; let fh, t = performance.now();
      if (order === 'seyrek+ayır') { fh = await fs.promises.open(f, 'w+'); o.işaret = flag(1) || undefined; await fh.truncate(size); } else { fh = await open(size); if (order === 'ayır+seyrek') o.işaret = flag(1) || undefined; }
      o.hazırlık = ms(t); t = performance.now(); const free = fs.statfsSync(d).bavail;
      for (let r = 0; r < size / N / w; r++) await Promise.all(Array.from({ length: N }, (_, k) => fh.write(b, 0, w, (k * size) / N + r * w)));
      o.yazma = ms(t); o.yazarkenDolanMB = Math.round((free - fs.statfsSync(d).bavail) * fs.statfsSync(d).bsize / MB); await fh.close();
      if (win) { o.parça = extents(); if (order !== 'düz') { t = performance.now(); o.kaldırma = flag(0) || undefined; o.kaldırmaSüresi = ms(t); } o.sonDurum = run('sparse', 'queryflag', f); }
      fs.rmSync(f); console.log(order, w / 1024 + ' KB', JSON.stringify(o));
    }
    fs.rmdirSync(d);
  },
  /** Seyrek işareti kalan ISO Windows'ta bağlanıyor mu? */
  async iso() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-iso-')), f = path.join(d, 'a.iso'), { iso } = require('./helpers');
    const mount = () => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `$ErrorActionPreference='Stop'; $i=Mount-DiskImage -ImagePath '${f}' -PassThru; $l=($i|Get-Volume).DriveLetter; (Get-ChildItem ($l+':\\')).Name; Dismount-DiskImage -ImagePath '${f}'|Out-Null`], { stdio: 'pipe' }).toString().trim(); } catch (e) { return 'HATA ' + String(e.stderr || e.message).trim().slice(0, 300); } };
    fs.writeFileSync(f, iso('DENEME.TXT', Buffer.alloc(300000, 'lu'))); console.log('düz:', mount()); execFileSync('fsutil', ['sparse', 'setflag', f]); console.log('seyrek:', mount()); execFileSync('fsutil', ['sparse', 'setflag', f, '0']); console.log('işaret kalkınca:', mount());
  },
  async profil() {
    const { Session } = require('inspector/promises'), s = new Session(); s.connect(); await s.post('Profiler.enable'); await trace(url, +conn); await s.post('Profiler.start'); const r = await trace(url, +conn), { profile: p } = await s.post('Profiler.stop');
    const ids = new Map(p.nodes.map((n) => [n.id, n.callFrame])), self = new Map(); p.samples.forEach((x, i) => { const f = ids.get(x), k = `${f.functionName || '(adsız)'} ${f.url.split(/[\\/]/).slice(-2).join('/')}:${f.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + p.timeDeltas[i] / 1000); });
    console.log(JSON.stringify(r)); for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log(v.toFixed(0).padStart(6), 'ms ', k);
  },
};
parts[part](url).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
