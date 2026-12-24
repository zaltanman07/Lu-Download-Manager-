# Lu Downloader

Siyah-kırmızı, sade ve hızlı indirme yöneticisi. Windows öncelikli; Linux ve macOS'ta da çalışır.

## Kurulum

[Son sürüm](https://github.com/zaltanman07/Lu-Download-Manager-/releases/latest) sayfasından `Lu-Downloader-Kurulum-….exe` dosyasını indirip çalıştır. Kurmadan denemek için `Lu-Downloader-Tasinabilir-….exe` yeter; listesini ve ayarlarını yanındaki klasörde tutar (oraya yazılamıyorsa bilgisayarın kendi ayar klasöründe). Her açılışta kendini geçici klasöre açtığı için kurulu sürümden birkaç saniye geç gelir.

Kurulum dosyası imzasız olduğundan Windows "bilgisayarınızı korudu" diyebilir: **Ek bilgi > Yine de çalıştır**. Windows 11'de *Akıllı Uygulama Denetimi* açıksa imzasız programlar hiç çalışmaz, tek programa izin de verilemez: *Windows Güvenliği > Uygulama ve tarayıcı denetimi*'nden kapatman gerekir (bazı güncel sürümlerde sonradan geri açılamayabiliyor). Kaldırınca indirdiğin dosyalar, indirme listesi ve ayarlar kalır.

## Özellikler

- **Hızlı indirme:** Dosya başına 32'ye kadar bağlantı. Biten bağlantı kalan en büyük parçayı böler, boşta beklemez. Ayna sunucular birlikte kullanılabilir.
- **Beklemeden başlama:** Ekleme penceresi açıkken dosya arkada inmeye başlar; onaylayınca kaldığı yerden sürer, vazgeçince silinir. VLC gibi sitelerin "indirmen birkaç saniye içinde başlayacak" sayfası da beklenmez.
- **Paylaşım bağlantıları:** Google Drive ve Dropbox bağlantısı yapıştırılınca sayfası değil, dosyanın kendisi iner. Drive'da dosyanın indirme kotası dolmuşsa bunu söyler. Yapıştırılan bağlantı dosya değil de web sayfasıysa pencere uyarır, sayfayı tarayıcıda açar.
- **Kaldığı yerden devam:** Kopma, kapanma ve elektrik kesintisi sonrası sürer. İnternet giderse indirmeler vazgeçmeden bekler, gelince kendileri sürer (bir indirme üst üste bağlanamayınca Windows'un kendi yoklama adresine ve GitHub'a bakılır). Bağlantının süresi dolduysa yenisi yapıştırılır, inen kısım korunur. Başka bir dosyaysa parçalar karıştırılmaz.
- **Toplu indirme:** Panodaki metin ve biçimli içerikteki bütün bağlantılar, `foto[01-20].jpg` kalıpları, liste içe aktarma (TXT, IDM EF2, HTML), sürükle-bırak.
- **Video ve ses:** yt-dlp + FFmpeg ile kalite seçimi, MP3/M4A, oynatma listesi, kesit indirme, HLS/DASH, canlı yayın kaydı. Altyazılar videoyla birlikte kendiliğinden iner (iki dile kadar, ayrı dosya ya da videonun içinde). Siteler değiştikçe yt-dlp kendini günceller. Üyelik isteyen videoda oturumu tarayıcı eklentisi gönderir; Firefox'unki doğrudan okunur (Windows'ta Chrome ve Edge bunu engelliyor). DRM korumalı içerik indirilemez.
- **Diğer türler:** HTTP(S), FTP(S), torrent, magnet.
- **Düzen:** Uzantıya, siteye ve türe göre kategori klasörleri; site ya da aya göre alt klasör; kuyruklar ve zamanlama.
- **Denetim:** Genel, indirme başına ve saate göre hız sınırı; SHA/MD5 doğrulama; ZIP açma; bitince kapat/uyut; istatistik; mini pencere; komut paleti (Ctrl+K).
- **Otomasyon:** Saatlik veri kotası, değişen dosyayı yeniden indirme, siteyi düzenli tarayıp yalnızca yeni dosyaları alma.
- **Otomatik bağlantı sayısı:** İndirme sürerken hızı ölçer, 16 bağlantıdan 32'ye kadar yalnızca hız artıyorsa çıkar, sunucu sınır koyarsa iner. Bulduğu sayıyı site başına 3 gün hatırlar.
- **Telefondan gönderme:** Ayarlar > Telefon'daki karekod okutulur; aynı ağdaki telefondan yapıştırılan bağlantı bilgisayarda iner; bağlantı bir video sayfasıysa içindeki video iner. Windows güvenlik duvarı telefonu engelliyorsa uygulama söyler ve izin verdirir. Varsayılan olarak kapalıdır.
- **Otomatik güncelleme:** `package.json` sürümü artırılıp gönderilince testleri geçen sürüm GitHub Releases'ta yayınlanır, uygulama kendini günceller. Depo herkese açıkken ayar gerekmez; gizliyse Ayarlar > Genel'e, bu depoda yalnızca *Contents: Read* izni olan bir GitHub anahtarı girilir. Taşınabilir sürüm yalnızca haber verir.
- **Ağ:** Sistem proxy'si ve PAC (yanıt vermeyen proxy'nin yedeğine geçer), elle HTTP/SOCKS proxy, Basic ve Digest giriş. NTLM/Kerberos desteklenmez.
- **Tarayıcı eklentisi:** İndirmeleri devralır, videonun üzerinde kalite menüsü açar (1080p, 720p, MP3...), sayfadaki tüm bağlantıları gönderir.

## Eklentiyi kurma

Uygulamada **Ayarlar > Tarayıcı > Yolu kopyala**. Chrome/Edge/Brave/Opera'da `chrome://extensions` sayfasında Geliştirici modunu aç, **Paketlenmemiş öğe yükle** de, çıkan penceredeki Klasör kutusuna yapıştır, **Klasör Seç**'e bas; klasör açılıp boş görünürse bir daha bas (Windows ilkinde klasörün içine girer). Edge açılışta uzantıları kapatmayı önerirse “Şimdi değil”i seç. Eşleşme anahtarı klasörde hazır gelir; klasörü kimseyle paylaşma.

IDM'in ya da başka bir indirme yöneticisinin eklentisi de açıksa ikisi çakışabilir; birini kapat.

## Bilinen sınırlar

- **Tarayıcı:** Eklenti Chromium tarayıcılarında çalışır (Chrome, Edge, Brave, Opera), Firefox'ta yok. Sayfanın kendi içinde ürettiği (`blob:`) ve form göndererek başlayan indirmeler tarayıcıda kalır; ayarladığın boyuttan küçük dosyalar da öyle. Site, oynatıcının yerine çıplak video öğesini tam ekran yapıyorsa o sırada düğme çıkamaz.
- **Video:** DRM korumalı video inmez. YouTube otomatik çeviri altyazısını bazen vermez, o altyazı atlanır. Canlı yayın kaydı ve kesit indirme yavaşlatılamaz; harcadığı, öteki indirmelerin payından düşülür. Video araçları ilk kullanımda iner; uygulama antivirüsün engellediğini söylerse `%APPDATA%\Lu Downloader\araclar` klasörüne izin ver.
- **Duraklatıp sürdürme:** Elektrik kesilirse son 15 saniyede inen kısım yeniden iner. Çökmeden hemen önceki bir saniyede eklenen bağlantı listede olmayabilir.
- **Dosyalar:** Yalnızca ZIP kendiliğinden açılır. Açılan klasör, indirme silinse ya da başka kategoriye taşınsa da yerinde kalır. "Yeniden indir" eski dosyayı silmez, yenisini "(2)" diye kaydeder.
- **Ağ:** FTP tek bağlantıyla iner. Yalnızca v2 olan torrentler desteklenmez; torrent eşlerine yalnızca TCP ile bağlanılır, inen torrent paylaşılmaz. Sertifikası gerçekten geçersiz siteden dosya inmez; böyle bir indirmeyi Alt'a basıp tıklayarak tarayıcıya bırakabilirsin. Telefon sayfası yerel ağda şifresiz (HTTP) çalışır.

## Geliştirme

```
npm install
npm start
npm run dist:win     # Windows kurulum dosyası (dist/)
```

| Test | Ne sınar |
| --- | --- |
| `npm test` | İndirme motoru, kuyruk, güvenlik (Electron gerekmez) |
| `npm run test:motor` | Bozuk sunucular, kopmalar, torrent, FTP, yt-dlp ve FFmpeg ile video ve altyazı; inerken çekilen USB bellek (Windows'ta yönetici ister); her dosya işleminde program öldürülünce ya da elektrik kesilince kayıp var mı |
| `npm run test:arayuz` | Gerçek uygulamada ekleme, toplu indirme, dosya doğruluğu |
| `npm run test:ayrinti` | Uygulamadaki her düğme, pencere ve ayar |
| `npm run test:maymun` | Rastgele binlerce tıklama, yazı ve tuş; sonunda uygulama toparlanıyor mu |
| `npm run test:eklenti` | Gerçek Chromium + eklenti + HLS video |
| `npm run test:gorsel` | 4 pencere boyutu, 2 dil, 352 ekranda taşma/örtüşme/kontrast |
| `test/kurulum.js`, `test/sihirbaz.js`, `test/guncelleme.js`, `test/tasinabilir.js`, `test/kullanici.ps1`, `test/acilis.js` | Windows'ta kurulum, sihirbazın her sayfası, kaldırma, kendi kendine güncelleme, taşınabilir sürümün açılışı, yönetici olmayan hesap, oturum açılınca başlama. Önce `test/olcek.ps1 150`, `test/turkce.ps1` ya da `test/defender.ps1` çalışırsa hepsi o ekran ölçeğinde, Türkçe Windows'ta, Windows Defender açıkken sınanır |
| `test/herkes.js` | "Herkes için" kurulum: başka bir Windows kullanıcısında uygulama açıkken üzerine kurma, güncelleme, kaldırma (yalnızca GitHub makinesinde) |
| `test/duvar.js`, `test/proxy.js` | Windows güvenlik duvarı telefonu engelleyince uygulamanın bunu görmesi ve izin verdirmesi; sistemin proxy ayarı ve PAC betiği (Windows'ta yalnızca GitHub makinesinde) |
| `test/uzun.js` | Uzun kullanım: dakikalarca aralıksız indirip silince bellek, açık dosya ya da arkada kalan program birikiyor mu |
| `test/youtube.js` | YouTube'un imza kodunu yt-dlp'ye uygulamanın kendi Node'uyla çözdürür (site bu makinelere videoyu vermediğinden yalnızca bu adım) |
| `test/torrent.js` | Torrent gerçek ağda: Debian'ın kurulum görüntüsü yalnızca DHT ile, izleyiciyle ve `.torrent` dosyasından |
| `test/siteler.js` | Gerçek sitelerden kopyalanıp elle yapıştırılan bağlantılar (VLC, Google Drive, Dropbox, 7-Zip, Steam…): dosyanın adı ve boyutu geliyor mu |

`test/uzun.js`, `test/torrent.js`, `test/siteler.js` ve `test/acilis.js` dışındakiler her gönderimde GitHub'ın Windows makinesinde de çalışır; ölçek, Türkçe Windows ve Defender turları elle başlatılır. Motor denemeleri Python'da `pyftpdlib` ve `pyOpenSSL`, ondan sonrakiler Playwright ister (`npm i --no-save playwright && npx playwright install chromium`).

`src/core` motor (Electron'dan bağımsız), `src/main` ana süreç, `src/renderer` arayüz, `extension` tarayıcı eklentisi.
