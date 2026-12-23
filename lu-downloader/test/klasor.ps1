# Tarayicinin "Paketlenmemis oge yukle" penceresinde kullanicinin yaptigini yapar: panodaki yolu Klasor kutusuna yapistirir, pencere kapanana dek Klasor Sec'e (Enter) basar. test/e2e.js kullanir.
param([string]$Resim)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$Oge = [Windows.Automation.AutomationElement]; $Alan = [Windows.Automation.TreeScope]; $Hepsi = [Windows.Automation.Condition]::TrueCondition
function Kosul($ozellik, $deger) { New-Object Windows.Automation.PropertyCondition($ozellik, $deger) }
function Cek($ad) { $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $b = New-Object Drawing.Bitmap $s.Width, $s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size); $b.Save((Join-Path $Resim "$ad.png")) }
# Klasor kutusu (1152) olan pencere; masaustunde baska iletisim pencereleri de durabilir.
function Pencere {
  $sinif = Kosul $Oge::ClassNameProperty '#32770'; $kutu = Kosul $Oge::AutomationIdProperty '1152'
  foreach ($w in $Oge::RootElement.FindAll($Alan::Children, $Hepsi)) {
    $aday = @(); if ($w.Current.ClassName -eq '#32770') { $aday += $w } elseif ($w.Current.ClassName -like 'Chrome_WidgetWin*') { foreach ($x in $w.FindAll($Alan::Children, $sinif)) { $aday += $x } }
    foreach ($x in $aday) { if ($x.FindFirst($Alan::Descendants, $kutu)) { return $x } }
  }
}
$p = $null; foreach ($i in 1..40) { $p = Pencere; if ($p) { break }; Start-Sleep -Milliseconds 250 }
if (-not $p) { Cek '19-klasor-penceresi'; $Oge::RootElement.FindAll($Alan::Children, $Hepsi) | ForEach-Object { "$($_.Current.ClassName): $($_.Current.Name)" }; throw 'klasor penceresi acilmadi' }
"pencere: $($p.Current.Name)"; "pano: $([Windows.Forms.Clipboard]::GetText())"
Start-Sleep -Milliseconds 800; "odak: $($Oge::FocusedElement.Current.Name) / $($Oge::FocusedElement.Current.AutomationId)"; Cek '19-klasor-penceresi'
# Imlec pencere acilinca zaten Klasor kutusundadir; kullanici da dogrudan yapistirir.
[Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 700; Cek '20-yapistirildi'
# Windows ilk basista klasorun icine girer (liste bos gorunur), ikincide secer. Uygulamadaki tarif de boyle der.
$kez = 0; while ($kez -lt 3 -and (Pencere)) { [Windows.Forms.SendKeys]::SendWait('{ENTER}'); $kez++; Start-Sleep 2; Cek "21-secildi-$kez" }
"Klasor Sec'e basma sayisi: $kez"
