'use strict';
// Windows güvenlik duvarı ve telefon sayfası. Makinenin kurallarını değiştirir, bu yüzden yalnızca GitHub'ın makinesinde çalışır.
// node test/duvar.js        engel görülüyor mu, uygulamanın düğmesi kaldırıyor mu
// node test/duvar.js tam    ayrıca Windows'un sorusuna basılır, dışarıdan (kapsayıcıdan) gerçekten bağlanılır; görüntüler ekran klasörüne
// node test/duvar.js oku    yönetici olmayan hesap kuralları okuyabiliyor mu
const assert = require('assert'), fs = require('fs'), path = require('path'), { execFileSync, execFile, spawn, spawnSync } = require('child_process'); const { Phone, lanAddresses } = require('../src/core/phone');
if (process.platform !== 'win32' || !process.env.CI) { console.log('ATLANDI: güvenlik duvarı denemesi yalnızca GitHub makinesinde'); process.exit(0); }
const is = process.argv[2], tam = is === 'tam' || is === 'izin', exe = process.execPath, ps = (s) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ProgressPreference='SilentlyContinue'; ${s}`], { encoding: 'utf8', env: { ...process.env, LU_P: exe } }).trim();
const KURAL = 'Get-NetFirewallApplicationFilter -Program $env:LU_P -ErrorAction SilentlyContinue | Get-NetFirewallRule', sil = () => ps(`${KURAL} | Remove-NetFirewallRule; exit 0`), kurallar = () => ps(`${KURAL} | % { "$($_.Action)/$($_.Profile)/$($_.DisplayName)" }; exit 0`).split(/\r?\n/).filter(Boolean);
const ip = () => lanAddresses()[0], PORT = 17899, IMG = 'mcr.microsoft.com/windows/nanoserver:ltsc2025';
const cek = (ad) => { if (!tam) return; fs.mkdirSync('ekran', { recursive: true }); ps(`Add-Type -A System.Windows.Forms,System.Drawing; $r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $r.Width,$r.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.resolve('ekran', ad + '.png')}')`); };
/** Windows'un sorusu ekranın ortasında: solda "İzin ver", sağda "İptal". */
const bas = (dx) => ps(`Add-Type -A System.Windows.Forms; Add-Type 'using System.Runtime.InteropServices; public class F { [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(int f,int x,int y,int d,int e); }'; $r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; [void][F]::SetCursorPos($r.Width/2+(${dx}),$r.Height/2+143); Start-Sleep -m 300; [F]::mouse_event(2,0,0,0,0); [F]::mouse_event(4,0,0,0,0)`);
/** Kapsayıcı başka bir bilgisayar gibi bağlanır. Beklerken bu süreç durmamalı: sayfayı sunan o. */
const disari = () => new Promise((ok) => { execFile('docker', ['run', '--rm', IMG, 'curl.exe', '-s', '-m', '6', '-o', 'NUL', '-w', '%{http_code}', `http://${ip()}:${PORT}/`], { encoding: 'utf8' }, (_e, s) => ok(s.trim())); }), dis = async (kod) => { if (tam) assert.equal(await disari(), kod); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), baska = (arg) => new Promise((ok) => { spawn(exe, [__filename, arg], { stdio: 'inherit' }).on('exit', ok); });
const telefon = async () => { const p = new Phone({ token: 'x', lang: () => 'tr', onLinks: () => ({}), status: () => [] }); assert.ok(await p.listen(PORT)); return p; };
const bekle = async (p, engelli) => { const t = Date.now(); let l; for (;;) { l = await p.blocked(); if (l.includes(ip()) === engelli) return Date.now() - t; if (Date.now() - t > 20000) throw new Error(`beklenen ${engelli ? 'engel' : 'izin'}, görülen ${JSON.stringify(l)}; kurallar ${kurallar()}`); } };
let gecti = 0, sorun = 0; const t = async (ad, f) => { try { console.log(`✓ ${ad}`, (await f()) || ''); gecti++; } catch (e) { sorun++; console.log(`✗ ${ad}\n    ${e.stack}`); cek('hata' + sorun); } };
(async () => {
  if (is === 'dinle') { const p = await telefon(); await sleep(9000); p.close(); return process.exit(0); }
  if (is === 'izin') { // yeni süreç: Windows aynı sürece ikinci kez sormuyor
    await t('Windows\'un sorusuna "İzin ver" denince engel kendiliğinden gidiyor', async () => { const p = await telefon(); await bekle(p, true); await dis('000'); cek('4-soru'); bas(-100); await bekle(p, false); cek('5-izin'); await dis('200'); p.close(); return kurallar().join(' '); }); process.exit(sorun);
  }
  if (is === 'oku') { const p = await telefon(), a = Date.now(), l = await p.blocked(); console.log('engelli:', l, 'kural:', p.rule, Date.now() - a, 'ms'); p.close(); process.exit(p.rule ? 0 : 1); }
  console.log(ps('Get-NetConnectionProfile | % { "$($_.InterfaceAlias): $($_.NetworkCategory)" }'), '|', ip()); sil(); ps('Set-NetFirewallProfile -All -Enabled True -NotifyOnListen True -DefaultInboundAction Block'); if (tam) { ps('Start-Service docker; exit 0'); for (let i = 0; i < 40 && spawnSync('docker', ['info'], { stdio: 'ignore' }).status; i++) await sleep(2000); console.log(spawnSync('docker', ['pull', '-q', IMG], { encoding: 'utf8' }).stdout.trim()); }
  let p;
  await t('soru yanıtlanmadan engel görülüyor', async () => { p = await telefon(); const ms = await bekle(p, true); cek('1-soru'); await dis('000'); return `${ms} ms, ${kurallar().join(' ')}`; });
  { // soru açık kalmasın: sonraki denemelerin pencerelerini örtüyor
    await t('Windows\'un sorusuna "İptal" denince engel kalıyor' + (tam ? ', program yeniden açılınca bir daha sorulmuyor (3-yeniden.png)' : ''), async () => { bas(100); await sleep(3000); cek('2-iptal'); assert.equal((await p.blocked()).includes(ip()), true); await dis('000'); if (!tam) return kurallar().join(' '); p.close(); const b = baska('dinle'); await sleep(6000); cek('3-yeniden'); await b; p = await telefon(); return kurallar().join(' '); });
  }
  await t('uygulamanın "İzin ver" düğmesi engeli kaldırıyor', async () => { await bekle(p, true); const a = Date.now(); await p.allow(); const b = Date.now() - a; await bekle(p, false); await dis('200'); return `${b} ms, ${kurallar().join(' ')}`; });
  await t('ağ "Genel" iken yalnız özel ağa izin varsa engel görülüyor, düğme onu da açıyor', async () => { sil(); ps('New-NetFirewallRule -DisplayName "ozel ag" -Direction Inbound -Program $env:LU_P -Action Allow -Profile Private | Out-Null'); await bekle(p, true); await dis('000'); await p.allow(); await bekle(p, false); await dis('200'); return kurallar().join(' '); });
  if (tam) { p.close(); sil(); sorun += await baska('izin'); p = await telefon(); }
  await t('güvenlik duvarı kapalıysa engel denmiyor', async () => { sil(); ps('New-NetFirewallRule -DisplayName engel -Direction Inbound -Program $env:LU_P -Action Block | Out-Null'); await bekle(p, true); ps('Set-NetFirewallProfile -All -Enabled False'); try { await bekle(p, false); } finally { ps('Set-NetFirewallProfile -All -Enabled True'); } });
  await t('uygulamanın internete çıkışı engelliyken doğru neden söyleniyor, izin verilince indirme sürüyor', async () => {
    const { manager, until, settle } = require('./helpers'), m = manager({ retries: 0 }); ps('New-NetFirewallRule -DisplayName cikis -Direction Outbound -Program $env:LU_P -Action Block | Out-Null'); await sleep(1500);
    try { const it = m.items.get(m.add({ url: 'http://www.msftconnecttest.com/connecttest.txt' })); await until(() => it.retryAt || ['error', 'completed'].includes(it.status), 60000); const e = it.error || {}; assert.deepEqual([it.status, e.code], ['queued', 'blocked'], JSON.stringify(e)); sil(); await sleep(1500); it.retryAt = 0; m.pump(); await settle(m, it.id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); return e.message; } finally { sil(); await m.close(); }
  });
  p.close(); sil(); console.log(`güvenlik duvarı: ${gecti} deneme geçti, ${sorun} sorun`); process.exit(sorun ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
