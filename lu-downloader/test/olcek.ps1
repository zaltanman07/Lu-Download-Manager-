# Ekran cozunurlugunu ve Windows olcegini degistirir (yalnizca GitHub makinesinde): powershell -File test/olcek.ps1 150
# Yeni olcek, bundan sonra baslayan programlarda gecerlidir.
param([int]$Yuzde = 150, [int]$En = 1920, [int]$Boy = 1080)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'yalnizca GitHub makinesinde' }
Add-Type @'
using System; using System.Runtime.InteropServices;
public class Olcek {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Mode { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name; public short spec, driver, size, extra; public int fields, x, y, orient, fixedOut; public short color, duplex, yres, tt, collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string form; public short log; public int bpp, w, h, flags, freq, i1, i2, i3, i4, i5, i6, i7, i8; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string n, int m, ref Mode d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsW(ref Mode d, int f);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SystemParametersInfoW(int a, int u, IntPtr p, int w);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] static extern int GetSystemMetrics(int i); [DllImport("user32.dll")] static extern int GetDpiForSystem();
  public static string Boyut(int w, int h) { var d = new Mode(); d.size = (short)Marshal.SizeOf(typeof(Mode)); if (!EnumDisplaySettingsW(null, -1, ref d)) return "okunamadi"; string s = d.w + "x" + d.h; d.w = w; d.h = h; d.fields = 0x180000; return s + " -> " + ChangeDisplaySettingsW(ref d, 1); }
  public static string Adim(int n) { return SystemParametersInfoW(0x9F, n, IntPtr.Zero, 1) + " " + Marshal.GetLastWin32Error(); }
  public static string Simdi() { SetProcessDPIAware(); return GetSystemMetrics(0) + "x" + GetSystemMetrics(1) + " " + GetDpiForSystem() + " dpi"; }
}
'@
if ($Yuzde -eq 0) { [Olcek]::Simdi(); exit 0 }
'cozunurluk ' + [Olcek]::Boyut($En, $Boy); Start-Sleep 2
$adim = @(100, 125, 150, 175, 200, 225, 250).IndexOf($Yuzde); 'olcek ' + [Olcek]::Adim($adim); Start-Sleep 3
$simdi = powershell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath 0; "simdi $simdi"
if ($simdi -notmatch (' ' + [int]($Yuzde * 0.96) + ' dpi')) { throw "olcek degismedi: $simdi" }
