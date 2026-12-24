# Deneme makinesinin Windows'unu Turkceye cevirir: dil paketi, arayuz dili, sayi ve tarih bicimi. Yalnizca GitHub'in makinesinde: powershell test/turkce.ps1 [-Hizli]
# -Hizli: dil paketini beklemez (kurulumu yarim saati asabiliyor); bicim Turkce olur, arayuz dili yalnizca kayit defterinden tanitilir, Windows'un kendi yazilari Ingilizce kalir.
# Turkcede "I" kucultulunce "i" degil noktasiz harf olur, ondalik ayraci virguldur; kurulum da dilini Windows'un arayuz dilinden secer.
param([switch]$Hizli)
if (-not $env:GITHUB_ACTIONS) { 'yalnizca GitHub makinesinde'; exit 1 }
$t = Get-Date
if ($Hizli) {
  $m = 'HKLM:\SYSTEM\CurrentControlSet\Control\MUI\UILanguages\tr-TR'; New-Item $m -Force | Out-Null
  New-ItemProperty $m LCID -PropertyType DWord -Value 0x41f -Force | Out-Null; New-ItemProperty $m Type -PropertyType DWord -Value 0x91 -Force | Out-Null
} else { try { Install-Language tr-TR | Out-String | Write-Host } catch { "dil paketi kurulamadi: $_" }; 'dil paketi ' + [int]((Get-Date) - $t).TotalSeconds + ' sn' }
foreach ($x in { Set-WinUserLanguageList tr-TR -Force }, { Set-WinUILanguageOverride tr-TR }, { Set-Culture tr-TR }, { Set-WinHomeLocation 235 }) { try { & $x } catch { "$x : $_" } }
New-ItemProperty 'HKCU:\Control Panel\Desktop' PreferredUILanguages -PropertyType MultiString -Value 'tr-TR' -Force | Out-Null
$bak = @'
Add-Type -Namespace Lu -Name Dil -MemberDefinition '[DllImport("kernel32.dll")] public static extern ushort GetUserDefaultUILanguage();'
$a = [cultureinfo]::CurrentCulture.Name + ' ' + [cultureinfo]::CurrentUICulture.Name + ' ' + [int][char]('I'.ToLower()) + ' ' + (1.5).ToString() + ' ' + [Lu.Dil]::GetUserDefaultUILanguage()
$a; if ($a -ne 'tr-TR tr-TR 305 1,5 1055') { exit 1 }
'@
$son = powershell -NoProfile -EncodedCommand ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($bak))); $kod = $LASTEXITCODE; $son
if ($Hizli) { exit [int]("$son" -notmatch '^tr-TR \S+ 305 1,5 ') } # burada yalnizca bicim sart
exit $kod
