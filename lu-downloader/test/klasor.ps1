# Tarayicinin "Paketlenmemis oge yukle" penceresinde kullanicinin yaptigini yapar: panodaki yolu Klasor kutusuna yapistirip secer. test/e2e.js kullanir.
param([string]$Resim)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$Oge = [Windows.Automation.AutomationElement]; $Alan = [Windows.Automation.TreeScope]
function Kosul($ozellik, $deger) { New-Object Windows.Automation.PropertyCondition($ozellik, $deger) }
function Cek($ad) { $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $b = New-Object Drawing.Bitmap $s.Width, $s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size); $b.Save((Join-Path $Resim "$ad.png")) }
$pencere = $null; $sinif = Kosul $Oge::ClassNameProperty '#32770'
foreach ($i in 1..40) {
  foreach ($w in $Oge::RootElement.FindAll($Alan::Children, [Windows.Automation.Condition]::TrueCondition)) {
    if ($w.Current.ClassName -eq '#32770') { $pencere = $w } elseif ($w.Current.ClassName -like 'Chrome_WidgetWin*') { $x = $w.FindFirst($Alan::Children, $sinif); if ($x) { $pencere = $x } }
  }
  if ($pencere) { break }; Start-Sleep -Milliseconds 250
}
if (-not $pencere) { Cek '19-klasor-penceresi'; $Oge::RootElement.FindAll($Alan::Children, [Windows.Automation.Condition]::TrueCondition) | ForEach-Object { "$($_.Current.ClassName): $($_.Current.Name)" }; throw 'klasor penceresi acilmadi' }
"pencere: $($pencere.Current.Name)"; "pano: $([Windows.Forms.Clipboard]::GetText())"
Start-Sleep -Milliseconds 800; "odak: $($Oge::FocusedElement.Current.Name) / $($Oge::FocusedElement.Current.AutomationId)"; Cek '19-klasor-penceresi'
# Imlec pencere acilinca zaten Klasor kutusundadir; kullanici da dogrudan yapistirir.
[Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 700; Cek '20-yapistirildi'
# Windows ilk basista klasorun icine girer (liste bos gorunur), ikincide secer. Uygulamadaki tarif de boyle der.
$kez = 0
while ($kez -lt 3) {
  try { $dugme = $pencere.FindFirst($Alan::Children, (Kosul $Oge::AutomationIdProperty '1')); if (-not $dugme) { break }; $dugme.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { break }
  $kez++; Start-Sleep 2; Cek "21-secildi-$kez"
}
"Klasor Sec'e basma sayisi: $kez"
