'use strict';
// Gerçek sitelerden kopyalanıp elle yapıştırılan bağlantılar, elle koşulur: node test/siteler.js [indir]
// Her birinde dosyanın adı ve boyutu gelmeli, web sayfası değil. "indir" denirse özeti yazılı küçükler sonuna kadar iner.
const fs = require('fs'), { manager, settle, sha } = require('./helpers'), indir = process.argv[2] === 'indir';
const L = [
  ['VLC (bekletme sayfası)', 'https://get.videolan.org/vlc/3.0.21/win64/vlc-3.0.21-win64.exe', /^vlc.*\.exe$/, '9742689a50e96ddc04d80ceff046b28da2beefd617be18166f8c5e715ec60c59'],
  ['Google Drive, küçük', 'https://drive.google.com/file/d/17BHrSrwWKjYsOgTMmoqrIjDy6Fa2o_gP/view?usp=sharing', /test_y\.h5\.gz$/, '0a522005fccc8bbd04c5a117bfaf81d8da2676f03a29d7499f71d0a0bd6068ef'],
  ['Google Drive, 363 MB', 'https://drive.google.com/file/d/1GUCogbp16PMGa39thoMMeWxp7Rp5oM8Q/view?usp=sharing', /^WIDER_val\.zip$/],
  ['Dropbox', 'https://www.dropbox.com/s/nelirfsxnmcfbfh/youtube-dl%20test%20video%20%27%C3%A4%22BaW_jenozKc.mp4?dl=0', /\.mp4$/, '3032fddf3508d3dd54309b4c17545adf9645e2c0a7f7f2c9d64a4e066f5244b4'],
  ['Dropbox, yeni biçim', 'https://www.dropbox.com/scl/fi/r2kd2skcy5ylbbta5y1pz/DJI_0003.MP4?dl=0&rlkey=wcdgqangn7t3lnmmv6li9mu9h', /\.mp4$/i],
  ['7-Zip', 'https://www.7-zip.org/a/7z2409-x64.exe', /^7z.*\.exe$/], ['WinRAR', 'https://www.win-rar.com/fileadmin/winrar-versions/winrar/winrar-x64-701tr.exe', /\.exe$/], ['Python', 'https://www.python.org/ftp/python/3.13.1/python-3.13.1-amd64.exe', /\.exe$/],
  ['Firefox', 'https://download.mozilla.org/?product=firefox-latest-ssl&os=win64&lang=tr', /^Firefox.*\.exe$/], ['GIMP', 'https://download.gimp.org/gimp/v3.0/windows/gimp-3.0.6-setup.exe', /\.exe$/], ['Steam', 'https://cdn.akamai.steamstatic.com/client/installer/SteamSetup.exe', /\.exe$/],
  ['Discord', 'https://discord.com/api/downloads/distributions/app/installers/latest?channel=stable&platform=win&arch=x64', /\.exe$/], ['Telegram', 'https://telegram.org/dl/desktop/win64', /\.exe$/], ['Zoom', 'https://zoom.us/client/latest/ZoomInstallerFull.exe?archType=x64', /\.exe$/],
  ['TeamViewer', 'https://download.teamviewer.com/download/TeamViewer_Setup_x64.exe', /\.exe$/], ['OBS', 'https://cdn-fastly.obsproject.com/downloads/OBS-Studio-30.2.3-Windows-Installer.exe', /\.exe$/], ['VS Code', 'https://code.visualstudio.com/sha/download?build=stable&os=win32-x64-user', /\.exe$/],
  ['Node.js', 'https://nodejs.org/dist/v22.12.0/node-v22.12.0-x64.msi', /\.msi$/], ['NVIDIA', 'https://tr.download.nvidia.com/Windows/566.36/566.36-desktop-win10-win11-64bit-international-dch-whql.exe', /\.exe$/], ['archive.org', 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4', /\.mp4$/],
  ['Chrome', 'https://dl.google.com/chrome/install/latest/chrome_installer.exe', /\.exe$/], ['Spotify', 'https://download.scdn.co/SpotifySetup.exe', /\.exe$/], ['Epic Games', 'https://launcher-public-service-prod06.ol.epicgames.com/launcher/api/installer/download/EpicGamesLauncherInstaller.msi', /\.msi$/],
  ['AnyDesk', 'https://download.anydesk.com/AnyDesk.exe', /\.exe$/], ['Notepad++', 'https://github.com/notepad-plus-plus/notepad-plus-plus/releases/download/v8.7.5/npp.8.7.5.Installer.x64.exe', /^npp.*\.exe$/],
  ['SourceForge', 'https://sourceforge.net/projects/sevenzip/files/7-Zip/24.09/7z2409-x64.exe/download', /^7z.*\.exe$/, ''], ['Blender', 'https://www.blender.org/download/release/Blender4.3/blender-4.3.2-windows-x64.msi/', /^blender.*\.msi$/],
];
(async () => {
  const m = manager(); let kotu = 0, kapali = 0;
  for (const [ad, url, desen, ozet] of L) {
    const t = performance.now(), p = await m.probe(url), iyi = !p.error && desen.test(p.name) && p.size > 0, robot = p.error === 'http' && /403/.test(p.message); if (robot) kapali++; else if (!iyi) kotu++; // 403: Cloudflare, veri merkezindeki makineye dosyayı vermiyor
    console.log(`${iyi ? '✓' : robot ? '-' : '✗'} ${ad.padEnd(24)} ${robot ? 'site bu makineyi engelliyor (403), denenemedi' : p.error || `${p.name}, ${(p.size / 1e6).toFixed(1)} MB${p.resumable ? '' : ', tek parça'}`} (${((performance.now() - t) / 1000).toFixed(1)} sn)`);
    if (!iyi || !indir || ozet === undefined) continue;
    const t1 = performance.now(), id = m.add({ url }), it = await Promise.race([settle(m, id).catch(() => m.items.get(id)), new Promise((r) => setTimeout(() => r(m.items.get(id)), 3e5).unref())]), sn = (performance.now() - t1) / 1000, tam = it.status === 'completed' && fs.statSync(it.path).size === p.size && (!ozet || sha(fs.readFileSync(it.path)) === ozet);
    if (!tam) kotu++; console.log(`  ${tam ? '✓ indi' : '✗ inmedi: ' + it.status + ' ' + JSON.stringify(it.error) + ' ' + it.downloaded} ${sn.toFixed(1)} sn, ${(it.downloaded / 1e6 / sn).toFixed(0)} MB/sn${tam && ozet ? ', özeti tutuyor' : ''}`);
  }
  await m.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); console.log(`siteler: ${L.length} bağlantı, ${kotu} sorun, ${kapali} denenemedi`); process.exit(kotu ? 1 : 0);
})();
