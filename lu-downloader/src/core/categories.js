'use strict';
const path = require('path');

const x = (s) => s.split(' ');
/** 1.3.0'da eklenen uzantılar; eski kurulumlardaki kayıtlı kategorilere de bir kez eklenir. */
const MORE = {
  video: 'vtt ssa sub mts f4v asf rm rmvb divx 3g2 3gpp ogm mk3d m1v m2v mxf', music: 'm4b m4r oga mpga mka aif ape wv amr ac3 dts dsf weba', documents: 'docm xlsm xlsb pptm pps ppsx xps azw fb2 cbr cbz tex vsdx',
  archives: 'zipx tbz tbz2 txz tzst lz lz4 lzma z arj lzh ace', programs: 'msixbundle appxbundle msu xapk apks apkm ipa vhdx vmdk vdi ova flatpak snap', images: 'jfif jpe apng svgz heif jxl ai eps cr2 cr3 nef arw dng orf rw2 raf xcf tga dds',
};
const DEFAULT_CATEGORIES = [
  { id: 'video', name: 'Video', dir: 'Video', hosts: [], exts: x('mp4 mkv webm avi mov wmv flv m4v mpg mpeg 3gp ts m2ts vob ogv srt ass ' + MORE.video) },
  { id: 'music', name: 'Müzik', dir: 'Müzik', hosts: [], exts: x('mp3 m4a flac wav ogg opus aac wma aiff mid midi ' + MORE.music) },
  { id: 'documents', name: 'Belgeler', dir: 'Belgeler', hosts: [], exts: x('pdf doc docx xls xlsx ppt pptx odt ods odp txt rtf csv epub mobi azw3 djvu md ' + MORE.documents) },
  { id: 'archives', name: 'Arşivler', dir: 'Arşivler', hosts: [], exts: x('zip rar 7z tar gz tgz bz2 xz zst cab r00 r01 001 ' + MORE.archives) },
  { id: 'programs', name: 'Programlar', dir: 'Programlar', hosts: [], exts: x('exe msi msix appx apk dmg pkg deb rpm appimage jar iso img vhd ' + MORE.programs) },
  { id: 'images', name: 'Görseller', dir: 'Görseller', hosts: [], exts: x('jpg jpeg png gif webp avif svg bmp tif tiff psd heic ico raw ' + MORE.images) },
  { id: 'torrents', name: 'Torrent', dir: 'Torrent', hosts: [], exts: x('torrent') },
  { id: 'other', name: 'Diğer', dir: 'Diğer', hosts: [], exts: [] },
];

const PART = /^([rz]\d\d|0\d\d)$/; // .r15, .z03, .007: çok parçalı arşivin parçaları
/** İndirilebilir dosya uzantıları; web sayfası ve betik uzantıları bunların dışındadır. */
const FILE_EXTS = new Set(DEFAULT_CATEGORIES.flatMap((c) => c.exts));

function extOf(name) { return path.extname(name || '').slice(1).toLowerCase(); }

function hostMatches(host, rule) {
  const r = rule.trim().toLowerCase().replace(/^\*\./, '');
  return !!r && (host === r || host.endsWith('.' + r));
}

/** Önce site kuralı, sonra uzantı, sonra MIME türü. */
function categorize(cats, { name, url, type }) {
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  const bySite = cats.find((c) => (c.hosts || []).some((h) => hostMatches(host, h)));
  if (bySite) return bySite.id;
  const e = extOf(name);
  const byExt = e && (cats.find((c) => c.exts.includes(e)) || (PART.test(e) && cats.find((c) => c.exts.includes('rar'))));
  if (byExt) return byExt.id;
  const t = (type || '').split('/')[0];
  const map = { video: 'video', audio: 'music', image: 'images' };
  if (map[t] && cats.some((c) => c.id === map[t])) return map[t];
  return cats.some((c) => c.id === 'other') ? 'other' : cats[cats.length - 1].id;
}

/** Eski kayıttaki kategorilere yeni uzantıları ekler; kullanıcının başka bir kategoriye koyduğuna dokunmaz. */
function addExts(cats) {
  const used = new Set(cats.flatMap((c) => c.exts));
  for (const c of cats) if (Object.hasOwn(MORE, c.id)) c.exts.push(...x(MORE[c.id]).filter((e) => !used.has(e)));
  return cats;
}

module.exports = { PART, addExts, DEFAULT_CATEGORIES, FILE_EXTS, categorize, extOf, hostMatches };
