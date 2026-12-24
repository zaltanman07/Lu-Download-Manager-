<div align="center">

<img src="docs/logo.svg" width="104" alt="Lu Downloader logosu">

# Lu Downloader

**Hızlı, sade, siyah-kırmızı indirme yöneticisi.**<br>
Dosya, video ve torrent indirir. Tarayıcıdaki videonun üstüne indirme düğmesi koyar.

[![Son sürüm](https://img.shields.io/github/v/release/zaltanman07/Lu-Download-Manager-?label=son%20s%C3%BCr%C3%BCm&color=e8212e)](https://github.com/zaltanman07/Lu-Download-Manager-/releases/latest)
![Windows 10 ve 11](https://img.shields.io/badge/Windows-10%20%7C%2011-1d1a1a)
![Diller: Türkçe, İngilizce](https://img.shields.io/badge/dil-T%C3%BCrk%C3%A7e%20%7C%20English-1d1a1a)
[![Lisans: MIT](https://img.shields.io/badge/lisans-MIT-1d1a1a)](LICENSE)

### [⬇ Windows için indir](https://github.com/zaltanman07/Lu-Download-Manager-/releases/latest)

[Kurulum](#kurulum) · [Özellikler](#özellikler) · [Eklenti](#tarayıcı-eklentisi) · [Hız](#hız) · [Sınırlar](#bilinen-sınırlar) · [Sürüm notları](docs/SURUMLER.md) · [English](#english)

<img src="docs/liste.png" width="900" alt="İndirme listesi: üç dosya parçalar halinde iniyor, bitenler altta, solda kategoriler">

</div>

## Kurulum

[Son sürüm](https://github.com/zaltanman07/Lu-Download-Manager-/releases/latest) sayfasından birini seç:

| Dosya | Kime göre |
| --- | --- |
| `Lu-Downloader-Kurulum-….exe` | Çoğu kişiye. Kurulur, sonra kendini günceller. |
| `Lu-Downloader-Tasinabilir-….exe` | Kurmadan denemek ya da USB bellekte taşımak için. Yeni sürümü yalnızca haber verir. |

> **Windows uyarırsa:** Program imzasız olduğu için uyarı çıkabilir. **Ek bilgi > Yine de çalıştır** de. Windows 11'de *Akıllı Uygulama Denetimi* açıksa imzasız programlar hiç çalışmaz; ayrıntısı [burada](lu-downloader/README.md#kurulum).

## Özellikler

**İndirme**
- Dosya başına 32'ye kadar bağlantı. En hızlı sayıyı kendisi bulur, site başına hatırlar.
- Kopma, kapanma ya da elektrik kesintisinden sonra kaldığı yerden sürer. İnternet giderse bekler, gelince devam eder.
- Bağlantının süresi dolduysa yenisini yapıştırırsın, inen kısım korunur.
- HTTP, HTTPS, FTP, torrent ve magnet. Google Drive ve Dropbox paylaşım bağlantısından dosyanın kendisi iner.

**Video ve ses**
- Kalite seçimi, MP3 ve M4A, oynatma listesi, canlı yayın kaydı, videonun bir bölümünü indirme.
- Altyazılar videoyla birlikte iner: iki dile kadar, ayrı dosya ya da videonun içinde.

**Düzen**
- Her dosya türüne göre kendi klasörüne gider. İstersen siteye ya da aya göre de ayrılır.
- Kuyruklar, zamanlama, hız sınırı, veri kotası; bitince bilgisayarı kapatma ya da uyutma.

**Kolaylıklar**
- Panodaki bütün bağlantıları tek seferde alır; `foto[01-20].jpg` gibi kalıpları ve IDM listelerini de okur.
- Telefondan bağlantı gönderirsin, bilgisayarda iner.
- Türkçe ve İngilizce. Reklam yok.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/toplu.png" alt="Toplu ekleme penceresi: her bağlantının türü ve boyutu"><br><b>Toplu ekleme.</b> Dosyalar türüne göre ayrılır, boyutları gelir.</td>
<td width="50%" valign="top"><img src="docs/video.png" alt="Video ekleme penceresi: kalite, altyazı, kategori"><br><b>Video.</b> Kalite, altyazı ve klasör tek pencerede.</td>
</tr>
</table>

## Tarayıcı eklentisi

Videonun üzerine gelince düğme çıkar, kaliteyi seçersin. Tarayıcıda başlattığın indirmeleri de Lu Downloader devralır.

<div align="center"><img src="docs/eklenti.jpg" width="760" alt="Videonun üstünde Videoyu indir düğmesi ve açılan kalite menüsü"><br><br></div>

1. Uygulamada **Ayarlar > Tarayıcı > Yolu kopyala**.
2. Tarayıcıda `chrome://extensions` sayfasını aç, **Geliştirici modu**nu aç.
3. **Paketlenmemiş öğe yükle** de, kopyaladığın yolu yapıştırıp klasörü seç.

Chrome ve Edge'de denendi; Brave ve Opera'da da çalışması beklenir. IDM'in ya da başka bir indirme yöneticisinin eklentisi açıksa kapat, ikisi çakışabilir.

## Hız

1.3.7 ile IDM aynı Windows makinesinde, aynı dosyalarla, dönüşümlü olarak ölçüldü. IDM varsayılan ayarındaydı, süreler ortancadır:

| İndirilen | IDM | Lu Downloader |
| --- | ---: | ---: |
| Android Studio, 1,17 GB | 4,45 sn | **3,20 sn** |
| Google'dan 78 MB | 1,36 sn | **0,69 sn** |
| Node.js, 33 MB | 0,85 sn | **0,35 sn** |
| Yapay gecikme eklenmiş yerel sunucu | 16,2 sn | **4,6 sn** |

Ölçümler GitHub'ın çok hızlı internetinde yapıldı. Tek bağlantı evdeki hattını zaten dolduruyorsa fark kapanır. Ölçen betik: [`test/idm.js`](lu-downloader/test/idm.js).

## Bilinen sınırlar

- DRM korumalı video inmez.
- Firefox için eklenti yok.
- YouTube, denemelerin koştuğu sunuculara video vermediği için baştan sona denenemedi.
- Yalnızca ZIP dosyaları kendiliğinden açılır.
- FTP tek bağlantıyla iner; torrent indikten sonra paylaşılmaz.

Tam liste [ayrıntılı belgede](lu-downloader/README.md#bilinen-sınırlar).

## Geliştirme

```
cd lu-downloader
npm install
npm start
```

Electron ve düz JavaScript. Motor `lu-downloader/src/core` klasöründe, arayüzden bağımsız. Testlerin ne sınadığı ve sürümün nasıl çıktığı [ayrıntılı belgede](lu-downloader/README.md#geliştirme).

Hata mı buldun? [Issue aç](https://github.com/zaltanman07/Lu-Download-Manager-/issues/new); sürümü, Windows sürümünü ve bağlantının sitesini yazman yeter.

## Lisans

[MIT](LICENSE): kodu kullanabilir, değiştirebilir ve dağıtabilirsin; telif satırını koruman yeter. Kullanılan kütüphaneler ve Geist yazı tipi kendi lisanslarındadır.

## English

Lu Downloader is a fast, minimalist download manager for Windows, in Turkish and English. It downloads files over up to 32 connections, grabs videos with a button on the page (Chrome and Edge extension), handles torrents and FTP, resumes after crashes and sorts files into folders by type. [Download the latest release](https://github.com/zaltanman07/Lu-Download-Manager-/releases/latest). The app is unsigned, so Windows may warn you: choose *More info > Run anyway*.

---

<sub>Yalnızca indirme hakkın olan içeriği indir. Ekran görüntülerindeki filmler: *Big Buck Bunny* ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)) ve *Spring* ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), © Blender Foundation. Lu Downloader'ın Internet Download Manager'la bir bağlantısı yoktur. Video için [yt-dlp](https://github.com/yt-dlp/yt-dlp) ve [FFmpeg](https://ffmpeg.org) kullanılır.</sub>
