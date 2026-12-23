'use strict';
// Windows güvenlik duvarı ve telefon sayfası. Makinenin kurallarını değiştirir, bu yüzden yalnızca GitHub'ın makinesinde çalışır.
// node test/duvar.js        engel görülüyor mu, uygulamanın düğmesi kaldırıyor mu
// node test/duvar.js tam    ayrıca Windows'un sorusuna basılır, dışarıdan (kapsayıcıdan) gerçekten bağlanılır; görüntüler ekran klasörüne
// node test/duvar.js oku    yönetici olmayan hesap kuralları okuyabiliyor mu
const assert = require('assert'), fs = require('fs'), path = require('path'), { execFileSync, spawnSync } = require('child_process'); const { Phone, lanAddresses } = require('../src/core/phone');
if (process.platform !== 'win32' || !process.env.CI) { console.log('ATLANDI: güvenlik duvarı denemesi yalnızca GitHub makinesinde'); process.exit(0); }
const tam = process.argv[2] === 'tam', exe = process.execPath, ps = (s) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ProgressPreference='SilentlyContinue'; ${s}`], { encoding: 'utf8', env: { ...process.env, LU_P: exe } }).trim();
const KURAL = 'Get-NetFirewallApplicationFilter -Program $env:LU_P -ErrorAction SilentlyContinue | Get-NetFirewallRule', sil = () => ps(`${KURAL} | Remove-NetFirewallRule; exit 0`), kurallar = () => ps(`${KURAL} | % { "$($_.Action)/$($_.Profile)/$($_.DisplayName)" }; exit 0`).split(/\r?\n/).filter(Boolean);
const ip = () => lanAddresses()[0], PORT = 17899, IMG = 'mcr.microsoft.com/windows/nanoserver:ltsc2025';
const cek = (ad) => { if (!tam) return; fs.mkdirSync('ekran', { recursive: true }); ps(`Add-Type -A System.Windows.Forms,System.Drawing; $r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $r.Width,$r.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${path.resolve('ekran', ad + '.png')}')`); };
/** Windows'un sorusu ekranın ortasında: solda "İzin ver", sağda "İptal". */
const bas = (dx) => ps(`Add-Type -A System.Windows.Forms; Add-Type 'using System.Runtime.InteropServices; public class F { [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(int f,int x,int y,int d,int e); }'; $r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; [void][F]::SetCursorPos($r.Width/2+(${dx}),$r.Height/2+143); Start-Sleep -m 300; [F]::mouse_event(2,0,0,0,0); [F]::mouse_event(4,0,0,0,0)`);
const disari = () => (tam ? spawnSync('docker', ['run', '--rm', IMG, 'curl.exe', '-s', '-m', '6', '-o', 'NUL', '-w', '%{http_code}', `http://${ip()}:${PORT}/`], { encoding: 'utf8' }).stdout.trim() : null);
const telefon = async () => { const p = new Phone({ token: 'x', lang: () => 'tr', onLinks: () => ({}), status: () => [] }); assert.ok(await p.listen(PORT)); return p; };
const bekle = async (p, engelli) => { const t = Date.now(); let l; for (;;) { l = await p.blocked(); if (l.includes(ip()) === engelli) return Date.now() - t; if (Date.now() - t > 20000) throw new Error(`beklenen ${engelli ? 'engel' : 'izin'}, görülen ${JSON.stringify(l)}; kurallar ${kurallar()}`); } };
let gecti = 0, sorun = 0; const t = async (ad, f) => { try { console.log(`✓ ${ad}`, (await f()) || ''); gecti++; } catch (e) { sorun++; console.log(`✗ ${ad}\n    ${e.stack}`); cek('hata' + sorun); } };
(async () => {
  if (process.argv[2] === 'oku') { const p = await telefon(), a = Date.now(), l = await p.blocked(); console.log('engelli:', l, 'kural:', p.rule, Date.now() - a, 'ms'); p.close(); process.exit(p.rule ? 0 : 1); }
  console.log(ps('Get-NetConnectionProfile | % { "$($_.InterfaceAlias): $($_.NetworkCategory)" }'), '|', ip()); sil(); ps('Set-NetFirewallProfile -All -Enabled True -NotifyOnListen True -DefaultInboundAction Block'); if (tam) console.log(spawnSync('docker', ['pull', '-q', IMG], { encoding: 'utf8' }).stdout.trim());
  let p;
  await t('soru yanıtlanmadan engel görülüyor', async () => { p = await telefon(); const ms = await bekle(p, true); cek('1-soru'); if (tam) assert.equal(disari(), '000'); return `${ms} ms, ${kurallar().join(' ')}`; });
  if (tam) {
    await t('Windows\'un sorusuna "İptal" denince engel kalıyor, yeniden dinleyince bir daha sorulmuyor', async () => { bas(100); await new Promise((r) => setTimeout(r, 3000)); cek('2-iptal'); assert.equal((await p.blocked()).includes(ip()), true); assert.equal(disari(), '000'); p.close(); p = await telefon(); await new Promise((r) => setTimeout(r, 6000)); cek('3-yeniden'); return kurallar().join(' '); });
  }
  await t('uygulamanın "İzin ver" düğmesi engeli kaldırıyor', async () => { await bekle(p, true); const a = Date.now(); await p.allow(); const b = Date.now() - a; await bekle(p, false); if (tam) assert.equal(disari(), '200'); return `${b} ms, ${kurallar().join(' ')}`; });
  await t('ağ "Genel" iken yalnız özel ağa izin varsa engel görülüyor, düğme onu da açıyor', async () => { sil(); ps('New-NetFirewallRule -DisplayName "ozel ag" -Direction Inbound -Program $env:LU_P -Action Allow -Profile Private | Out-Null'); await bekle(p, true); if (tam) assert.equal(disari(), '000'); await p.allow(); await bekle(p, false); if (tam) assert.equal(disari(), '200'); return kurallar().join(' '); });
  if (tam) await t('Windows\'un sorusuna "İzin ver" denince engel kendiliğinden gidiyor', async () => { p.close(); sil(); p = await telefon(); await bekle(p, true); await new Promise((r) => setTimeout(r, 3000)); cek('4-soru'); bas(-100); await bekle(p, false); cek('5-izin'); assert.equal(disari(), '200'); return kurallar().join(' '); });
  await t('güvenlik duvarı kapalıysa engel denmiyor', async () => { sil(); ps('New-NetFirewallRule -DisplayName engel -Direction Inbound -Program $env:LU_P -Action Block | Out-Null'); await bekle(p, true); ps('Set-NetFirewallProfile -All -Enabled False'); try { await bekle(p, false); } finally { ps('Set-NetFirewallProfile -All -Enabled True'); } });
  p.close(); sil(); console.log(`güvenlik duvarı: ${gecti} deneme geçti, ${sorun} sorun`); process.exit(sorun ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
