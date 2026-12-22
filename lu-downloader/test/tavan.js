'use strict';
// Geçici ölçüm: aynı dosyayı aynı sayıda bağlantıyla farklı yollarla indirip hangi adımın sınırladığını bulur.
// node test/tavan.js URL "at:16 tek:16 toplu:16 ham:16 isci:16 curl:16" [kez]
const https = require('https'), tls = require('tls'), fs = require('fs'), os = require('os'), path = require('path'), { performance: P } = require('perf_hooks'), { spawn } = require('child_process'), { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const MB = 2 ** 20, agent = new https.Agent({ keepAlive: true });
const get = (url, a, b) => new Promise((ok, no) => https.get(url, { agent, headers: { Range: `bytes=${a}-${b}` } }, (r) => (r.statusCode > 300 && r.headers.location ? (r.resume(), get(new URL(r.headers.location, url).href, a, b).then(ok, no)) : ok(Object.assign(r, { son: url })))).on('error', no));
async function kol(mode, url, fh, p, e) {
  if (mode === 'ham') return ham(url, fh, p, e);
  const res = await get(url, p, e);
  if (mode === 'at') { await new Promise((ok, no) => res.on('data', () => {}).on('end', ok).on('error', no)); return; }
  if (mode === 'tek') { for await (const c of res) { await fh.write(c, 0, c.length, p); p += c.length; } return; }
  let q = [], n = 0, end = false, wake = null, err = null; const go = () => { if (wake) { wake(); wake = null; } };
  res.on('data', (c) => { q.push(c); n += c.length; if (n > 2 * MB) res.pause(); go(); }); res.on('end', () => { end = true; go(); }); res.on('error', (x) => { err = x; go(); });
  for (;;) { if (err) throw err; if (!n || (n < MB / 2 && !end)) { if (end && !n) return; await new Promise((r) => { wake = r; }); continue; } const l = q, k = n; q = []; n = 0; if (res.isPaused()) res.resume(); await fh.writev(l, p); p += k; }
}
/** http katmanı olmadan: çözülen veri doğrudan 1 MB'lık tampona, oradan diske. */
function ham(url, fh, p, e) {
  const u = new URL(url), free = []; let cur = null, n = 0, head = '', body = false, left = e - p + 1, writes = Promise.resolve(), acik = 0;
  return new Promise((ok, no) => {
    const flush = () => { const b = cur, k = n, at = p; p += k; n = 0; cur = null; acik++; writes = writes.then(() => fh.write(b, 0, k, at)).then(() => { free.push(b); if (--acik < 2) s.resume(); }); writes.catch(no); };
    const s = tls.connect({ host: u.hostname, port: u.port || 443, servername: u.hostname, onread: { buffer: () => (cur ||= free.pop() || Buffer.allocUnsafe(MB)).subarray(n), callback: (k) => {
      if (!body) { head += cur.toString('latin1', n, n + k); const i = head.indexOf('\r\n\r\n'); if (i < 0) return true; if (!/^HTTP\/1\.1 206/.test(head)) { no(new Error(head.slice(0, 80))); s.destroy(); return false; } body = true; const rest = Buffer.from(head.slice(i + 4), 'latin1'); rest.copy(cur, 0); n = rest.length; left -= n; } else { n += k; left -= k; }
      if (left <= 0) { flush(); s.destroy(); writes.then(ok, no); return false; }
      if (MB - n < 65536) { flush(); return acik < 2; } return true;
    } } }, () => s.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nRange: bytes=${p}-${e}\r\nConnection: close\r\n\r\n`)); s.on('error', no);
  });
}
async function hepsi(mode, url, size, N, dosya, bas = 0, say = N) { const fh = dosya && (await fs.promises.open(dosya, 'r+')), part = Math.ceil(size / N); await Promise.all(Array.from({ length: say }, (_, i) => { const p = (bas + i) * part; return kol(mode, url, fh, p, Math.min(size, p + part) - 1); })); if (fh) await fh.close(); }
if (!isMainThread) { const w = workerData; hepsi('toplu', w.url, w.size, w.N, w.dosya, w.bas, w.say).then(() => parentPort.postMessage(1)); return; }
(async () => {
  const [url0, liste, kez = 2] = process.argv.slice(2), h = await get(url0, 0, 0), size = +h.headers['content-range'].split('/')[1], url = h.son; h.resume(); const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-tavan-')), { sparse } = require('../src/core/util'); console.log((size / MB).toFixed(1), 'MB', new URL(url).hostname, os.cpus().length, 'çekirdek', os.cpus()[0].model, (os.totalmem() / 2 ** 30).toFixed(1), 'GB');
  for (let r = 0; r < +kez; r++) for (const x of liste.split(' ')) {
    const [mode, n] = x.split(':'), N = +n, dosya = path.join(d, 'a.bin'); { const fh = await fs.promises.open(dosya, 'w+'); await fh.truncate(size); await fh.close(); if (sparse.on) await sparse.mark(dosya); }
    const c0 = process.cpuUsage(), e0 = P.eventLoopUtilization(), t0 = P.now();
    try {
      if (mode === 'curl') { const part = Math.ceil(size / N), a = ['-s', '-Z', '--parallel-immediate', '--parallel-max', n]; for (let i = 0; i < N; i++) a.push(...(i ? ['--next', '-s'] : []), '-r', `${i * part}-${Math.min(size, (i + 1) * part) - 1}`, '-o', path.join(d, 'c' + i), url); await new Promise((ok, no) => spawn(process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'curl.exe') : 'curl', a, { stdio: 'inherit' }).on('close', (k) => (k ? no(new Error('curl ' + k)) : ok()))); }
      else if (mode.startsWith('isci')) { const K = +mode.slice(4) || 2; await Promise.all(Array.from({ length: K }, (_, k) => new Promise((ok, no) => new Worker(__filename, { workerData: { url, size, N, dosya, bas: k * (N / K), say: N / K } }).on('message', ok).on('error', no)))); }
      else await hepsi(mode, url, size, N, mode === 'at' ? null : dosya);
      const t = P.now() - t0, c = process.cpuUsage(c0); console.log(x.padEnd(9), t.toFixed(0).padStart(6), 'ms', (size / t / 1000).toFixed(0).padStart(4), 'MB/sn, işlemci', ((c.user + c.system) / 1000).toFixed(0), 'ms (çekirdek', ((c.system) / 1000).toFixed(0) + '), ana iş parçacığı %' + (P.eventLoopUtilization(e0).utilization * 100).toFixed(0));
    } catch (e) { console.log(x, 'HATA', e.message); }
    for (const f of fs.readdirSync(d)) fs.rmSync(path.join(d, f), { force: true, maxRetries: 10 }); await new Promise((r) => setTimeout(r, 500));
  }
  fs.rmSync(d, { recursive: true, force: true }); process.exit();
})().catch((e) => { console.error(e); process.exit(1); });
