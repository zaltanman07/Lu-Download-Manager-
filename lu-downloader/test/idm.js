'use strict';
// IDM ile hız karşılaştırması (yalnızca Windows): node test/idm.js "C:\...\IDMan.exe"
// Sanal ağ: 80 ms gecikme, bağlantı başına 0,25-2,5 MB/sn. İki program da aynı tohumu görür, sıra her turda değişir.
const http = require('http'); const crypto = require('crypto'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn, spawnSync } = require('child_process'); const { manager, until, sha } = require('./helpers');
const IDM = process.argv[2]; const D = crypto.randomBytes(80 * 2 ** 20); const want = sha(D);
let seed = 1; let open = 0; let peak = 0;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const srv = http.createServer((q, r) => {
  const s = q.socket; s.rate ||= (0.25 + 2.25 * rnd() ** 2) * 2 ** 20;
  const m = /(\d+)-(\d*)/.exec(q.headers.range || ''); let p = m ? +m[1] : 0; const e = m && m[2] ? +m[2] : D.length - 1;
  peak = Math.max(peak, ++open); r.on('close', () => open--);
  setTimeout(() => {
    r.writeHead(m ? 206 : 200, { ...(m ? { 'Content-Range': `bytes ${p}-${e}/${D.length}` } : {}), 'Accept-Ranges': 'bytes', 'Content-Length': e - p + 1, ETag: '"x"', 'Content-Type': 'application/octet-stream' });
    if (q.method === 'HEAD') return r.end();
    let last = Date.now(); // Windows zamanlayıcısı kaba: geçen süreye göre gönder
    const t = setInterval(() => { if (r.destroyed) return clearInterval(t); const now = Date.now(); if (r.writableNeedDrain) { last = now; return; } const n = Math.min(e + 1, p + Math.floor(s.rate * (now - last) / 1000)); last = now; if (n > p) r.write(D.subarray(p, n)); p = n; if (p > e) { clearInterval(t); r.end(); } }, 25);
  }, 80);
});
const shot = (n) => spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -A System.Windows.Forms,System.Drawing; $b=New-Object Drawing.Bitmap 1920,1080; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.resolve('ekran', n + '.png')}')`]);
async function lu(url, name, conn) { const m = manager({ connections: conn }); const t = Date.now(); const id = m.add({ url, name }); await until(() => ['completed', 'error'].includes(m.items.get(id).status), 150000); const s = (Date.now() - t) / 1000; const f = m.items.get(id).path; const h = f && sha(fs.readFileSync(f)); await m.close(); return { s, h }; }
async function idm(url, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idm-')); const f = path.join(dir, name); const t = Date.now();
  spawn(IDM, ['/d', url, '/p', dir, '/f', name, '/n'], { detached: true, stdio: 'ignore' }).unref();
  let done = 0;
  try { await until(() => { if (!fs.existsSync(f) || !fs.statSync(f).size) return false; done ||= Date.now(); try { fs.closeSync(fs.openSync(f, 'r+')); return true; } catch { return false; } }, 150000); } catch { shot('idm-takildi-' + name); return { s: NaN }; }
  return { s: (done - t) / 1000, h: sha(fs.readFileSync(f)) };
}
(async () => {
  fs.mkdirSync('ekran', { recursive: true });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  spawn(IDM, ['/onboot'], { detached: true, stdio: 'ignore' }).unref(); await new Promise((r) => setTimeout(r, 8000)); shot('idm-acilis');
  const T = { lu: [], idm: [] }; const seeds = [11, 22, 33, 44, 55, 66];
  const warm = await idm(`${base}/isinma.bin`, 'isinma.bin'); console.log('ısınma (sayılmaz)', warm.s, warm.h === want, 'IDM bağlantı', peak); const conn = Math.max(8, Number(process.env.LU_CONN) || peak);
  for (const [i, sd] of seeds.entries()) for (const who of i % 2 ? ['idm', 'lu'] : ['lu', 'idm']) {
    seed = sd; peak = 0; const n = `${who}${sd}.bin`; const r = await (who === 'lu' ? lu : idm)(`${base}/${n}`, n, conn);
    T[who].push(r.s); console.log(`sanal ağ | tohum ${sd} | ${who} | ${r.s.toFixed(2)} sn | bağlantı ${peak} | ${r.h === want ? 'dosya sağlam' : 'DOSYA HATALI'}`);
  }
  // Gerçek internet: aynı dosya, dönüşümlü
  const real = 'https://nodejs.org/dist/v22.12.0/node-v22.12.0-win-x64.zip'; const R = { lu: [], idm: [] };
  for (let i = 0; i < 6; i++) for (const who of i % 2 ? ['idm', 'lu'] : ['lu', 'idm']) { const n = `g${who}${i}.zip`; const r = await (who === 'lu' ? lu : idm)(`${real}?${who}${i}`, n, conn); R[who].push(r.s); console.log(`internet | ${who} | ${r.s.toFixed(2)} sn | ${(r.h || '').slice(0, 12)}`); }
  const med = (a) => [...a].sort((x, y) => x - y).slice((a.length - 1) >> 1, (a.length >> 1) + 1).reduce((x, y, _, l) => x + y / l.length, 0).toFixed(2);
  console.log(`ORTANCA sanal ağ: Lu ${med(T.lu)} IDM ${med(T.idm)} | internet: Lu ${med(R.lu)} IDM ${med(R.idm)}`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
