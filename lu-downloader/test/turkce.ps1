# Deneme makinesinin Windows'unu Turkceye cevirir: dil paketi, arayuz dili, sayi ve tarih bicimi. Yalnizca GitHub'in makinesinde: powershell test/turkce.ps1
# Turkcede "I" kucultulunce "i" degil noktasiz harf olur, ondalik ayraci virguldur; kurulum da dilini Windows'un arayuz dilinden secer.
if (-not $env:GITHUB_ACTIONS) { 'yalnizca GitHub makinesinde'; exit 1 }
$t = Get-Date
try { Install-Language tr-TR | Out-String | Write-Host } catch { "dil paketi kurulamadi: $_" }
'dil paketi ' + [int]((Get-Date) - $t).TotalSeconds + ' sn'
Set-WinUserLanguageList tr-TR -Force; Set-WinUILanguageOverride tr-TR; Set-Culture tr-TR; Set-WinHomeLocation 235
New-ItemProperty 'HKCU:\Control Panel\Desktop' PreferredUILanguages -PropertyType MultiString -Value 'tr-TR' -Force | Out-Null
$bak = @'
Add-Type -Namespace Lu -Name Dil -MemberDefinition '[DllImport("kernel32.dll")] public static extern ushort GetUserDefaultUILanguage();'
$a = [cultureinfo]::CurrentCulture.Name + ' ' + [cultureinfo]::CurrentUICulture.Name + ' ' + [int][char]('I'.ToLower()) + ' ' + (1.5).ToString() + ' ' + [Lu.Dil]::GetUserDefaultUILanguage()
$a; if ($a -ne 'tr-TR tr-TR 305 1,5 1055') { exit 1 }
'@
powershell -NoProfile -EncodedCommand ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($bak)))
exit $LASTEXITCODE
