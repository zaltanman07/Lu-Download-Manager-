# Yonetici olmayan, yeni acilmis bir Windows hesabinda kurulum ve uygulama denemesi (GitHub kosucusu hep yonetici).
# pwsh test/kullanici.ps1 KURULUM.exe TASINABILIR.exe PAKETLENMIS.exe
param([string]$Kur, [string]$Tas, [string]$Exe)
$ErrorActionPreference = 'Stop'
$ad = 'lu-deneme'; $parola = 'Lu-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + 'a1!' # 14 harfi gecince Windows soru sorar
net user $ad $parola /add | Out-Null; if ($LASTEXITCODE) { throw 'hesap acilamadi' }
$kim = New-Object pscredential($ad, (ConvertTo-SecureString $parola -AsPlainText -Force))
$proje = (Get-Location).Path; $kok = Split-Path $proje
icacls $kok /grant "${ad}:(OI)(CI)M" /T /C /Q | Out-Null
$is = Join-Path $kok 'kullanici'; New-Item -ItemType Directory -Force $is | Out-Null; icacls $is /grant "${ad}:(OI)(CI)M" /Q | Out-Null
$sira = @(
  @{ ad = 'yetki'; komut = 'whoami /groups | findstr /c:"S-1-5-32-544" & node -e "const {sparse}=require(''./src/core/util''),fs=require(''fs''),f=require(''os'').tmpdir()+''/seyrek.bin'';fs.writeFileSync(f,'''');sparse.mark(f).then((ok)=>console.log(''seyrek isareti:'',ok))"' },
  @{ ad = 'kurulum'; komut = "node test/kurulum.js `"$Kur`" `"$Tas`"" },
  @{ ad = 'arayuz'; komut = "set `"LU_EXE=$Exe`" & node test/e2e.js arayuz" },
  @{ ad = 'motor'; komut = 'node test/motor/dosya.js' },
  @{ ad = 'duvar'; komut = 'node test/duvar.js oku' }
) | Where-Object { -not $env:SEC -or $_.ad -match $env:SEC }
New-NetFirewallRule -DisplayName lu-oku -Direction Inbound -Program (Get-Command node).Source -Action Block | Out-Null # 'duvar' bunu gormeli
$kotu = 0
foreach ($s in $sira) {
  $cmd = Join-Path $is ($s.ad + '.cmd'); $out = Join-Path $is ($s.ad + '.txt'); $err = Join-Path $is ($s.ad + '-hata.txt')
  @"
@echo off
chcp 65001 >nul
set "USERPROFILE=C:\Users\$ad"
set "HOMEPATH=\Users\$ad"
set "USERNAME=$ad"
set "APPDATA=C:\Users\$ad\AppData\Roaming"
set "LOCALAPPDATA=C:\Users\$ad\AppData\Local"
set "TEMP=C:\Users\$ad\AppData\Local\Temp"
set "TMP=C:\Users\$ad\AppData\Local\Temp"
cd /d "$proje"
$($s.komut)
echo BITTI %errorlevel%
"@ | Set-Content -Encoding ascii $cmd
  "== $($s.ad)"; $t = Get-Date
  $p = Start-Process cmd.exe -ArgumentList "/c `"$cmd`"" -Credential $kim -LoadUserProfile -WorkingDirectory 'C:\' -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
  if (-not $p.WaitForExit(420000)) { 'sure doldu'; $kotu++; taskkill /F /T /PID $p.Id | Out-Null }
  Get-Content -Encoding utf8 $out; Get-Content -Encoding utf8 $err -TotalCount 40; '({0:n0} sn)' -f ((Get-Date) - $t).TotalSeconds
  if ($s.ad -ne 'yetki' -and -not (Select-String -Quiet -Path $out -Pattern '^BITTI 0')) { $kotu++ }
}
Remove-NetFirewallRule -DisplayName lu-oku
"kullanici: $kotu sorun"; exit [int]($kotu -gt 0)
