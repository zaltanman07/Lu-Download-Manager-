'use strict';
// Hız zaman çizelgesi: indirmenin hangi adımı ne kadar sürüyor? node test/hiz.js ag|disk|profil [URL] [kez] [bağlantı]
// ag: gerçek adresten indirme; disk: ön ayırma ve uzak konuma yazma (NTFS aradaki boşluğu sıfırlar); profil: işlemciyi en çok neyin yorduğu
const fs = require('fs'), os = require('os'), path = require('path'), dns = require('dns'), { execFileSync } = require('child_process'), { manager, until } = require('./helpers');
const [part = 'ag', url, kez = 5, conn = 0] = process.argv.slice(2), med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const ms = (t) => +(performance.now() - t).toFixed(1);

/** Bir indirmenin adımlarını milisaniye olarak döndürür. */
async function trace(url, conn) {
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
    for (let i = 0; i < +kez; i++) { const r = await trace(`${url}?h${i}${Date.now()}`, +conn); T.push(r.bitti); console.log(JSON.stringify(r)); } console.log(`${h} ${conn || 'otomatik'} bağlantı: ortanca ${med(T)} ms`);
  },
  async disk() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-disk-')), b = Buffer.alloc(65536, 7), G = 2 ** 30, win = process.platform === 'win32';
    for (const [n, size] of [['80 MB', 80 * 2 ** 20], ['1 GB', G], ['8 GB', 8 * G]]) for (const sparse of win ? [false, true] : [false]) {
      const f = path.join(d, 'a.bin'), out = {}; let t = performance.now(); const fh = await fs.promises.open(f, 'w+'); await fh.truncate(size); out.ayirma = ms(t);
      if (sparse) { t = performance.now(); try { execFileSync('fsutil', ['sparse', 'setflag', f]); } catch (e) { out.hata = String(e.stdout || e.message).slice(0, 200); } out.fsutil = ms(t); }
      t = performance.now(); await fh.write(b, 0, b.length, size - b.length); out.sonaYazma = ms(t); t = performance.now(); await fh.write(b, 0, b.length, size >> 1); out.ortayaYazma = ms(t);
      t = performance.now(); const N = 1024; let i = 0; await Promise.all(Array.from({ length: 16 }, async () => { while (i < N) { const k = i++; await fh.write(b, 0, b.length, Math.floor((k * size) / N / 65536) * 65536); } })); out['64MB 16 koldan'] = ms(t);
      t = performance.now(); await fh.close(); fs.rmSync(f); out.silme = ms(t); console.log(n, sparse ? 'seyrek' : 'düz', JSON.stringify(out));
    }
    fs.rmdirSync(d);
  },
  async profil() {
    const { Session } = require('inspector/promises'), s = new Session(); s.connect(); await s.post('Profiler.enable'); await trace(url + '?isinma', +conn); await s.post('Profiler.start'); const r = await trace(url + '?p' + Date.now(), +conn), { profile: p } = await s.post('Profiler.stop');
    const ids = new Map(p.nodes.map((n) => [n.id, n.callFrame])), self = new Map(); p.samples.forEach((x, i) => { const f = ids.get(x), k = `${f.functionName || '(adsız)'} ${f.url.split(/[\\/]/).slice(-2).join('/')}:${f.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + p.timeDeltas[i] / 1000); });
    console.log(JSON.stringify(r)); for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log(v.toFixed(0).padStart(6), 'ms ', k);
  },
};
parts[part]().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
