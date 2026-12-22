'use strict';
// Hız zaman çizelgesi: indirmenin hangi adımı ne kadar sürüyor? node test/hiz.js ag|disk|profil [URL] [kez] [bağlantı]
// ag: gerçek adresten indirme; disk: ön ayırma ve uzak konuma yazma (NTFS aradaki boşluğu sıfırlar); profil: işlemciyi en çok neyin yorduğu
const fs = require('fs'), os = require('os'), path = require('path'), dns = require('dns'), { execFileSync } = require('child_process');
const [part = 'ag', url, kez = 5, conn = 0] = process.argv.slice(2), med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const ms = (t) => +(performance.now() - t).toFixed(1);

// 15 ms'den uzun süren dosya işlemleri: [ad, başlangıç, süre]
let slow = [], base = 0; for (const n of ['rename', 'writeFile', 'open', 'mkdir', 'stat', 'access', 'rm', 'unlink']) { const old = fs.promises[n]; fs.promises[n] = async (...a) => { const x = performance.now(); try { return await old.apply(fs.promises, a); } finally { if (performance.now() - x > 15) slow.push([n + (/Zone/.test(a[0]) ? ' işaret' : ''), Math.round(x - base), Math.round(performance.now() - x)]); } }; }

/** Bir indirmenin adımlarını milisaniye olarak döndürür. */
async function trace(url, conn) {
  const { manager, until } = require('./helpers');
  const m = manager(conn ? { connections: conn } : {}, process.env.LU_DIZIN && fs.mkdtempSync(path.join(process.env.LU_DIZIN, 'lu-'))), at = {}, t0 = (base = performance.now()), c0 = process.cpuUsage(), durus = { ms: 0 }, id = m.add({ url }), it = m.items.get(id), t = m.tasks.get(id); let peak = 0, seen = 0, seenAt = 0;
  const wrap = (name, f) => { const old = t[name]; t[name] = function (...a) { return f(() => old.apply(this, a)); }; };
  if (t.checkpoint) wrap('checkpoint', async (go) => { const x = performance.now(); await go(); (at.işleme ||= []).push([+(x - t0).toFixed(0), ms(x)]); });
  wrap('pool', (go) => { at.ilkYanit = ms(t0); return go(); });
  wrap('prepare', async (go) => { const x = performance.now(); await go(); at.hazırlık = ms(x); const c = t.fh.close; t.fh.close = async function () { const x = performance.now(); await c.call(this); at.kapanış = ms(x); }; if (t.marking) t.marking.then(() => { at.işaret = ms(x); }); });
  const son = m.complete; m.complete = (...a) => { at.motorBitti = ms(t0); return son.apply(m, a); };
  const conns = new Map(), iz = () => { const now = Math.round(performance.now() - t0); for (const w of t.workers) { let c = conns.get(w); if (!c) conns.set(w, (c = { ilk: now, s: w.seg && w.seg.p, sum: 0 })); if (w.open && !c.açık) c.açık = now; if (w.sum > c.sum) { if (!c.sum) c.veri = now; c.sum = w.sum; c.son = now; } } };
  const k = setInterval(() => { if (process.env.LU_IZ) iz(); if (it.downloaded !== seen) { if (seen && seen < it.size && performance.now() - seenAt > durus.ms) Object.assign(durus, { ms: ms(seenAt), an: +(seenAt - t0).toFixed(0), yer: '%' + Math.round((seen / it.size) * 100) }); seen = it.downloaded; seenAt = performance.now(); } const n = [...t.workers].filter((w) => w.open).length; if (n > peak) { peak = n; at.sonBaglanti = ms(t0); } for (const p of [10, 50, 90, 100]) if (!at['%' + p] && it.size > 0 && it.downloaded >= it.size * p / 100) at['%' + p] = ms(t0); }, 2);
  await until(() => ['completed', 'error'].includes(it.status), 120000).catch(() => console.log('BİTMEDİ', JSON.stringify({ inen: it.downloaded, hız: Math.round(it.speed), at, bağlantılar: [...t.workers].map((w) => ({ kalan: w.seg && w.seg.e - w.seg.p + 1, açık: w.open, bekliyor: w.waitingSince && Date.now() - w.waitingSince, istek: w.since && Date.now() - w.since, dinleniyor: w.resting, alınan: w.got })) }))); clearInterval(k); at.bitti = ms(t0); if (slow.length) at.yavaş = slow; slow = []; const c = process.cpuUsage(c0); if (it.error) console.log(it.error);
  if (process.env.LU_IZ) console.log([...conns.values()].map((c) => `  ${(c.s / 2 ** 20).toFixed(1)} MB'tan: istek ${c.ilk}, yanıt ${c.açık || '-'}, veri ${c.veri || '-'}..${c.son || '-'}, ${(c.sum / 2 ** 20).toFixed(2)} MB`).join('\n'));
  if (m.settled) await m.settled(id); await m.close(); await fs.promises.rm(m.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); return { ...at, durus, bağlantı: peak, işlemci: Math.round((c.user + c.system) / 1000), MB: +(it.size / 2 ** 20).toFixed(1) };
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
    for (const order of win ? ['düz', 'ayır+seyrek', 'seyrek+ayır'] : ['düz']) for (const flush of [false, true]) { // flush: yavaş indirmede olduğu gibi arada diske işlenir
      const size = 256 * MB, N = 16, w = 65536, o = {}; let fh, t = performance.now();
      if (order === 'seyrek+ayır') { fh = await fs.promises.open(f, 'w+'); o.işaret = flag(1) || undefined; await fh.truncate(size); } else { fh = await open(size); if (order === 'ayır+seyrek') o.işaret = flag(1) || undefined; }
      o.hazırlık = ms(t); if (win) o.boşkenParça = extents(); t = performance.now(); const free = fs.statfsSync(d).bavail;
      for (let r = 0; r < size / N / w; r++) { await Promise.all(Array.from({ length: N }, (_, k) => fh.write(b, 0, w, (k * size) / N + r * w))); if (flush && r % 8 === 7) await fh.datasync(); }
      o.yazma = ms(t); o.yazarkenDolanMB = Math.round((free - fs.statfsSync(d).bavail) * fs.statfsSync(d).bsize / MB); t = performance.now(); await fh.datasync(); o.işleme = ms(t); await fh.close();
      if (win) { o.parça = extents(); if (order !== 'düz') { t = performance.now(); o.kaldırma = flag(0) || undefined; o.kaldırmaSüresi = ms(t); } o.sonDurum = run('sparse', 'queryflag', f).includes('NOT') ? 'düz' : 'seyrek'; }
      fs.rmSync(f); console.log(order, flush ? 'arada işleyerek' : 'işlemeden', JSON.stringify(o));
    }
    { // diske işleme sürerken yeni yazmalar bekliyor mu?
      const fh = await open(768 * MB); if (win) flag(1); for (let i = 0; i < 512; i++) await fh.write(b, 0, MB, i * MB);
      const t0 = performance.now(), gaps = []; let busy = true, n = 0; const sync = fh.datasync().then(() => { busy = false; return ms(t0); });
      while (busy && n < 4000) { const t = performance.now(); await fh.write(b, 0, 65536, 512 * MB + n++ * 65536); gaps.push(ms(t)); await new Promise((r) => setTimeout(r, 1)); }
      console.log(`512 MB diske işleme ${await sync} ms; bu sırada ${n} yazma, en uzunu ${Math.max(...gaps)} ms, ortancası ${med(gaps)} ms`); await fh.close(); fs.rmSync(f);
    }
    fs.rmdirSync(d);
  },
  async profil() {
    const { Session } = require('inspector/promises'), s = new Session(); s.connect(); await s.post('Profiler.enable'); await trace(url, +conn); await s.post('Profiler.start'); const r = await trace(url, +conn), { profile: p } = await s.post('Profiler.stop');
    const ids = new Map(p.nodes.map((n) => [n.id, n.callFrame])), self = new Map(); p.samples.forEach((x, i) => { const f = ids.get(x), k = `${f.functionName || '(adsız)'} ${f.url.split(/[\\/]/).slice(-2).join('/')}:${f.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + p.timeDeltas[i] / 1000); });
    console.log(JSON.stringify(r)); for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log(v.toFixed(0).padStart(6), 'ms ', k);
  },
};
parts[part](url).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
