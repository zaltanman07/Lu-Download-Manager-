# Deneme makinesinde kapali duran Windows Defender'i ev bilgisayarindaki gibi acar. Yalnizca GitHub'in makinesinde: powershell test/defender.ps1 [ac|tara YOL...|bul]
# ac: gercek zamanli koruma, davranis ve betik denetimi, istenmeyen uygulama engeli. tara: verilen dosyalari tarar. bul: simdiye kadar yakalananlari yazar.
param([string]$Is = 'ac', [Parameter(ValueFromRemainingArguments)][string[]]$Yol)
if (-not $env:GITHUB_ACTIONS) { 'yalnizca GitHub makinesinde'; exit 1 }
$ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = $global:ErrorActionPreference = 'Continue'; $kod = 0 # genel deger: Defender'in komutlari kendi kapsamlarindan bakiyor
if ($Is -eq 'ac') {
  Set-Service WinDefend -StartupType Automatic -EA 0; Start-Service WinDefend -EA 0
  foreach ($x in @((Get-MpPreference).ExclusionPath)) { if ($x) { Remove-MpPreference -ExclusionPath $x } }
  Set-MpPreference -DisableRealtimeMonitoring $false -DisableBehaviorMonitoring $false -DisableIOAVProtection $false -DisableScriptScanning $false -DisableArchiveScanning $false -DisableBlockAtFirstSeen $false -MAPSReporting Advanced -SubmitSamplesConsent NeverSend -PUAProtection Enabled -ScanAvgCPULoadFactor 50
  foreach ($n in 1..6) { try { Update-MpSignature -EA Stop; break } catch { "imza guncellemesi ($n): $_"; Start-Sleep 15 } } # hizmet yeni surumune gecerken yanit vermiyor
  foreach ($n in 1..12) { Start-Sleep 5; try { if ((Get-MpComputerStatus -EA Stop).RealTimeProtectionEnabled) { break } } catch {}; Set-MpPreference -DisableRealtimeMonitoring $false -EA 0 }
  $s = Get-MpComputerStatus; $p = Get-MpPreference
  "koruma: gercek zamanli=$($s.RealTimeProtectionEnabled) dosya=$($s.OnAccessProtectionEnabled) indirilen=$($s.IoavProtectionEnabled) davranis=$($s.BehaviorMonitorEnabled) imza=$($s.AntivirusSignatureVersion) ($($s.AntivirusSignatureLastUpdated)) bulut=$($p.MAPSReporting) istenmeyen=$($p.PUAProtection) muaf='$($p.ExclusionPath)'"
  if (-not ($s.RealTimeProtectionEnabled -and $s.OnAccessProtectionEnabled) -or $p.ExclusionPath) { $kod = 1 }
}
if ($Is -eq 'tara') {
  $m = Get-ChildItem "$env:ProgramData\Microsoft\Windows Defender\Platform\*\MpCmdRun.exe" -EA 0 | Sort-Object LastWriteTime | Select-Object -Last 1 -Expand FullName; if (-not $m) { $m = "$env:ProgramFiles\Windows Defender\MpCmdRun.exe" }
  foreach ($y in $Yol) { foreach ($f in (Get-Item $y)) { $t = Get-Date; $o = & $m -Scan -ScanType 3 -File $f.FullName -DisableRemediation; "$(if ($LASTEXITCODE) { $kod = 1; 'YAKALANDI' } else { 'temiz' }): $($f.FullName) $([int]((Get-Date) - $t).TotalSeconds) sn | $(($o | Select-Object -Last 3) -join ' ')" } }
}
if ($Is -eq 'bul') {
  $b = @(Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-Windows Defender/Operational'; Id = 1006, 1015, 1116, 1117, 1121, 1160 } -EA 0); "yakalanan: $($b.Count)"; foreach ($x in $b) { $kod = 1; "$($x.TimeCreated) $($x.Id) " + ($x.Message -replace '\s+', ' ') }
}
exit $kod
