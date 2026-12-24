'use strict';
// IDM ile hız karşılaştırması (yalnızca Windows): node test/idm.js "C:\...\IDMan.exe"
// Sanal ağ: 80 ms gecikme, bağlantı başına 0,25-2,5 MB/sn. İki program da aynı tohumu görür, sıra her turda değişir.
// Üç eşleşme: iki program da aynı bağlantı sayısıyla; IDM kendi varsayılanıyla, Lu otomatik; IDM en yüksek ayarıyla (32), Lu otomatik.
const http = require('http'); const crypto = require('crypto'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn, spawnSync } = require('child_process'); const { manager, until, sha } = require('./helpers');
const IDM = process.argv[2]; const D = crypto.randomBytes(80 * 2 ** 20); const want = sha(D);
let seed = 1; let size = D.length; let open = 0; let peak = 0; let hello = 0; // hello: ilk isteğin geldiği an
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const srv = http.createServer((q, r) => {
  hello ||= Date.now(); if (q.url.includes('kucuk')) return r.end(D.subarray(0, 50000));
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
/** Turlar arasında, süre dışında: biriken "Download complete" pencerelerini kapatır, bekleyen yazmaları diske işler. Kalan pencerelerin adını döndürür. */
const PS = `$ProgressPreference='SilentlyContinue'; Add-Type 'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices; public class Pen { delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
public static bool Hayir(uint[] pids) { bool v = false; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (Array.IndexOf(pids, p) < 0 || !IsWindowVisible(h)) return true; IntPtr no = GetDlgItem(h, 7); if (no == IntPtr.Zero) return true; var s = new StringBuilder(50); GetWindowText(no, s, 50); if (s.ToString().Replace("&", "") != "No") return true; PostMessage(h, 0x111, (IntPtr)7, no); v = true; return true; }, IntPtr.Zero); return v; }
public static string Bak(uint[] pids, bool kapat) { var r = new List<string>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (Array.IndexOf(pids, p) < 0 || !IsWindowVisible(h)) return true; var s = new StringBuilder(300); GetWindowText(h, s, 300); if (s.Length == 0) return true; r.Add(s.ToString()); if (kapat && s.ToString().StartsWith("Download complete", StringComparison.OrdinalIgnoreCase)) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); return true; }, IntPtr.Zero); return String.Join(" / ", r); } }';
while (($l = [Console]::In.ReadLine()) -ne $null) { $p = [uint32[]]@(Get-Process IDMan -ErrorAction SilentlyContinue | % { $_.Id }); if ($l -eq 'hayir') { [Console]::Out.WriteLine('=' + $(if ([Pen]::Hayir($p)) { 'HAYIR' } else { '' })); continue }; $x = [Pen]::Bak($p, ($l -eq 'kapat')); if ($l -eq 'kapat') { [void][Pen]::Hayir($p); Start-Sleep -Milliseconds 300; $x = [Pen]::Bak($p, $true); Write-VolumeCache C -ErrorAction SilentlyContinue }; [Console]::Out.WriteLine('=' + $x) }`;
let ps, answer, queue = Promise.resolve();
const windows = (cmd) => (queue = queue.then(() => ask(cmd)));
const ask = (cmd) => new Promise((ok) => {
  if (!ps) { const f = path.join(os.tmpdir(), 'pencere.ps1'); fs.writeFileSync(f, '\ufeff' + PS); ps = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { stdio: ['pipe', 'pipe', 'inherit'] }); let b = ''; ps.stdout.setEncoding('utf8').on('data', (d) => { b += d; const l = b.split(/\r?\n/); b = l.pop(); for (const x of l) if (x[0] === '=' && answer) { answer(x.slice(1)); answer = null; } }); const mine = ps; ps.on('close', () => { if (ps !== mine) return; if (answer) answer('(pencere bakıcısı kapandı)'); ps = answer = null; }); }
  const t = setTimeout(() => { answer = null; if (ps) { ps.kill(); ps = null; } ok('(yanıt yok)'); }, 120000); answer = (x) => { clearTimeout(t); ok(x); }; ps.stdin.write(cmd + '\n');
});
const shot = (n) => spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -A System.Windows.Forms,System.Drawing; $b=New-Object Drawing.Bitmap 1920,1080; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.resolve('ekran', n + '.png')}')`]);
const drop = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {} }; // onlarca büyük dosya makinenin diskini doldurur
/** iz: saniyede dört kez [geçen sn, inen MB, bağlantı]; ortancanın çok üstünde kalan turun nerede beklediğini gösterir. */
async function lu(url, name, conn) {
  const m = manager(conn ? { connections: conn } : {}), t = Date.now(), id = m.add({ url, name }), it = m.items.get(id), iz = [], bak = setInterval(() => iz.push([(Date.now() - t) / 1000, it.downloaded / 1e6, m.tasks.get(id)?.workers?.size ?? 0]), 250);
  await until(() => ['completed', 'error'].includes(it.status), 150000).catch(() => {}); const s = (Date.now() - t) / 1000, ok = it.status === 'completed'; clearInterval(bak);
  const h = ok && sha(fs.readFileSync(it.path)); await m.close(); if (!ok) console.log('Lu indirmeyi bitirmedi:', name, it.status, JSON.stringify(it.error), 'boş yer', yer()); drop(m.root); return { s: ok ? s : NaN, h, iz, son: it.finalUrl };
}
const yer = () => { const d = fs.statfsSync(os.tmpdir()); return (d.bavail * d.bsize / 1e9).toFixed(1) + ' GB'; };
/** s: dosyanın yerinde belirdiği an, k: IDM'in dosyayı bitirip bıraktığı an. Başlamayan indirme bir kez daha denenir. */
async function idm(url, name, _, again = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idm-')); const f = path.join(dir, name); const t = Date.now();
  spawn(IDM, ['/d', url, '/p', dir, '/f', name, '/n'], { detached: true, stdio: 'ignore' }).unref();
  let done = 0, nag = false; const look = setInterval(async () => { if (!done && (await windows('hayir')) === 'HAYIR') nag = true; }, 4000); // deneme sürümünün hatırlatma penceresi indirmeyi bekletir: Hayır denir, o tur sayılmaz, bitince baştan ölçülür
  try { await until(() => { if (!fs.existsSync(f) || !fs.statSync(f).size) return false; done ||= Date.now(); try { fs.closeSync(fs.openSync(f, 'r+')); return true; } catch { return false; } }, 45000 + size / 4e4); } catch { shot('idm-takildi-' + name); console.log('IDM indirmeyi bitirmedi:', name, 'açık pencereleri:', await windows('bak'), '| kapatılınca:', await windows('kapat'), '|', 'geçici klasöründe:', spawnSync('powershell', ['-NoProfile', '-Command', 'Get-ChildItem $env:APPDATA\\IDM\\DwnlData -Recurse -File | Sort-Object LastWriteTime | Select-Object -Last 12 | % { $_.Name + " " + $_.Length + " " + $_.LastWriteTime.ToString("HH:mm:ss") }'], { encoding: 'utf8' }).stdout.replace(/\s+/g, ' '), fs.readdirSync(dir)); return again ? idm(url, 'y' + name, _, false) : { s: NaN }; }
  finally { clearInterval(look); }
  if (nag) { console.log('IDM hatırlatma penceresi açtı, tur yineleniyor:', name); return idm(url, 'y' + name, _, again); }
  const k = (Date.now() - t) / 1000, h = sha(fs.readFileSync(f)); drop(dir); return { s: (done - t) / 1000, k, h };
}
/** IDM komut satırından, Lu programın içinden başlatılıyor: IDM'in komutu alıp ilk isteği göndermesi (sn) ayrıca ölçülür ki fark olduğundan büyük görünmesin. */
async function lag(base) {
  const a = []; for (let i = 0; i < 7; i++) { const n = `kucuk${process.hrtime.bigint()}.bin`, t = Date.now(); hello = 0; await idm(`${base}/${n}`, n); if (hello) a.push((hello - t) / 1000); }
  console.log('IDM ilk isteğe kadar:', a.map((x) => x.toFixed(2)).join(' '), 'sn'); return med(a);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** IDM'in bağlantı sayısı ayarı kayıt defterindedir; açılışta okunur. Tutup tutmadığı sunucudaki bağlantı sayısından görülür. */
async function idmWith(n) {
  spawnSync('taskkill', ['/F', '/IM', 'IDMan.exe']); await wait(1500);
  if (n) spawnSync('reg', ['add', 'HKCU\\Software\\DownloadManager', '/v', 'MaxConnectionsNumber', '/t', 'REG_DWORD', '/d', String(n), '/f']);
  spawn(IDM, ['/onboot'], { detached: true, stdio: 'ignore' }).unref(); await wait(7000);
}
const med = (a) => { const l = a.filter((x) => x > 0).sort((x, y) => x - y), n = l.length; return n ? (l[(n - 1) >> 1] + l[n >> 1]) / 2 : NaN; };
const best = (T) => `${T.lu.filter((x, i) => x < T.idm[i]).length}/${T.idm.filter((x) => x > 0).length}`; // IDM'in bitirmediği tur sayılmaz, Lu'nun bitirmediği (NaN) kaybedilmiş sayılır
(async () => {
  fs.mkdirSync('ekran', { recursive: true }); const only = (process.argv[3] || 'esit,varsayilan,en-yuksek,internet').split(','), sum = [];
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  await idmWith(0); shot('idm-acilis'); peak = 0; const warm = await idm(`${base}/isinma.bin`, 'isinma.bin'), first = peak; console.log('ısınma (sayılmaz)', warm.s, warm.h === want, 'IDM bağlantı', first, '| pencereler:', await windows('bak'), '| kapatılınca:', await windows('kapat'));
  const race = async (title, seeds, conn) => {
    const T = { lu: [], idm: [] };
    for (const [i, sd] of seeds.entries()) for (const who of i % 2 ? ['idm', 'lu'] : ['lu', 'idm']) {
      await windows('kapat'); seed = sd; peak = 0; const n = `${title}-${who}${sd}.bin`, r = await (who === 'lu' ? lu : idm)(`${base}/${n}`, n, conn);
      T[who].push(r.s); if (!r.s) continue; console.log(`${title} | tohum ${sd} | ${who} | ${r.s.toFixed(2)} sn | bağlantı ${peak} | ${r.h === want ? 'dosya sağlam' : 'DOSYA HATALI'}`);
    }
    sum.push(`${title}: Lu ${med(T.lu).toFixed(2)} IDM ${med(T.idm).toFixed(2)} sn, Lu ${best(T)} turda önde`);
  };
  if (only.includes('esit')) await race('esit', [11, 22, 33, 44], Math.max(8, first));
  if (only.includes('varsayilan')) await race('varsayilan', [111, 122, 133, 144, 155, 166], 0);
  if (only.includes('en-yuksek')) { await idmWith(32); await race('en-yuksek', [211, 222, 233, 244, 255, 266], 0); }
  // Gerçek internet: aynı dosyalar, dönüşümlü; IDM o anki ayarıyla, Lu otomatik
  if (only.includes('internet')) for (const n of [32, 0]) { await idmWith(n); const late = await lag(base); for (const [real, rounds] of [['https://nodejs.org/dist/v22.12.0/node-v22.12.0-win-x64.zip', 11], ['https://dl.google.com/go/go1.23.4.windows-amd64.zip', 11], ['https://redirector.gvt1.com/edgedl/android/studio/ide-zips/2024.2.1.11/android-studio-2024.2.1.11-windows.zip', 4]]) {
    const R = { lu: [], idm: [], k: [] }, izler = [], host = `${new URL(real).hostname}, IDM ${n || 'varsayılan'}`; let same = new Set();
    for (let i = 0; i < rounds; i++) for (const who of i % 2 ? ['idm', 'lu'] : ['lu', 'idm']) { const u = `${real}?${who}${n}${i}`, f = `g${who}${n}${i}.zip`; size = 0; for await (const c of (await fetch(u)).body) size += c.length; /* sunucunun önbelleği iki program için de dolu olsun */ await windows('kapat'); const r = await (who === 'lu' ? lu : idm)(u, f, 0); R[who].push(r.s); if (r.iz) izler.push(r); if (r.k) R.k.push(r.k); if (r.h) same.add(r.h); console.log(`${host} | ${who} | ${r.s.toFixed(2)} sn${r.k ? ` (bıraktığı an ${r.k.toFixed(2)})` : ''} | ${(r.h || '').slice(0, 12)}`); }
    for (const r of izler) if (r.s > 2 * med(R.lu)) console.log(`${host} | yavaş kalan tur, ${r.s.toFixed(2)} sn | ${r.son && new URL(r.son).hostname} | sn:MB(bağlantı) ${r.iz.filter((_, i) => i % Math.ceil(r.iz.length / 40) === 0).map(([a, b, c]) => `${a.toFixed(1)}:${b.toFixed(0)}(${c})`).join(' ')}`);
    console.log(`${host} | boş yer ${yer()}`);
    sum.push(`${host}: Lu ${med(R.lu).toFixed(2)} IDM ${med(R.idm).toFixed(2)} (${med(R.k).toFixed(2)}) sn, Lu ${best(R)} turda önde; IDM'in başlama payı (${late.toFixed(2)} sn) düşülünce ${(med(R.idm) - late).toFixed(2)} sn, ${best({ lu: R.lu, idm: R.idm.map((x) => x - late) })}${same.size > 1 ? ', DOSYALAR FARKLI' : ''}`);
  } }
  console.log('ORTANCA\n' + sum.join('\n')); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
