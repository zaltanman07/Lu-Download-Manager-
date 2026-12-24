'use strict';
// Arka plan, sayfadaki düğme ve açılır pencere aynı sözlüğü kullanır. Dil uygulamadan gelir, chrome.storage.local'da durur.
var LuDil = (() => {
  const EN = {
    'Videoyu indir': 'Download video', 'Seçenekler alınıyor…': 'Getting options…', 'Video araçları ilk kez hazırlanıyor, bir iki dakika sürebilir…': 'Setting up video tools for the first time, this can take a minute or two…',
    'Lu Downloader açık değil. Uygulamayı başlatıp tekrar dene.': 'Lu Downloader is not running. Start it and try again.', 'Eklenti yenilendi. Sayfayı yenileyip tekrar dene.': 'The extension was updated. Reload the page and try again.',
    'Bu video DRM korumalı, indirilemez.': 'This video is DRM protected and cannot be downloaded.', 'Site giriş istiyor. Bu sitede giriş yapıp tekrar dene.': 'The site requires a login. Sign in here and try again.', 'Burada indirilebilir video bulunamadı.': 'No downloadable video found here.', 'Site yanıt vermedi, tekrar dene.': 'The site did not respond, try again.', 'Site bağlantıyı reddetti.': 'The site refused the request.', 'Video araçları indirilemedi. İnternet bağlantını denetle.': 'Could not download the video tools. Check your internet connection.', 'Video aracı çalıştırılamadı, antivirüs engelliyor olabilir.': 'Could not run the video tool, your antivirus may be blocking it.', 'Bilgisayarının C: diskinde yer kalmamış.': 'There is no space left on your C: drive.', 'Güvenlik duvarı Lu Downloader’ın internete çıkışını engelliyor.': 'A firewall is blocking Lu Downloader’s internet access.', 'Video okunamadı.': 'Could not read the video.',
    'En iyi kalite': 'Best quality', 'Yalnızca ses (MP3)': 'Audio only (MP3)', 'Diğer seçenekler…': 'More options…', 'Oynatma listesi': 'Playlist', 'video': 'videos',
    'Gönderiliyor…': 'Sending…', 'Gönderilemedi. Lu Downloader açık mı?': 'Could not send. Is Lu Downloader running?', 'Bu video zaten listende.': 'This video is already in your list.', 'Lu Downloader’a gönderildi.': 'Sent to Lu Downloader.',
    'Lu ile indir': 'Download with Lu', 'Seçimdeki bağlantıları Lu ile indir': 'Download selected links with Lu', 'Sayfadaki tüm bağlantıları Lu ile indir': 'Download all links on this page with Lu', 'Sayfadaki videoyu Lu ile indir': 'Download the video on this page with Lu',
    'Lu Downloader açık değil': 'Lu Downloader is not running', 'Bu adres indirilemez': 'This address cannot be downloaded',
    'İndirmeleri yakala': 'Catch downloads', 'Videonun üstünde düğme göster': 'Show a button on videos', 'Sayfadaki videoyu indir': 'Download the video on this page', 'Tüm bağlantıları indir': 'Download all links', 'Bu sayfada kullanılamaz.': 'Not available on this page.', 'Bu sayfada bağlantı bulunamadı.': 'No links found on this page.', 'Akış': 'Stream', 'tüm kaliteler': 'all qualities',
  };
  let lang = /^tr/i.test(navigator.language) ? 'tr' : 'en';
  const ready = chrome.storage.local.get('lang').then((s) => { if (s.lang) lang = s.lang; }, () => {});
  return { ready, T: (s) => (lang === 'en' ? EN[s] || s : s), get lang() { return lang; }, set lang(v) { lang = v; }, words: Object.keys(EN) };
})();
