'use strict';
// Adı türünü söylemeyen dosyanın uzantısı: sunucunun bildirdiği türden ya da dosyanın içeriğinden bulunur.
const fs = require('fs'); const zlib = require('zlib');
const { splitExt } = require('./util'); const { DEFAULT_CATEGORIES, FILE_EXTS, PART } = require('./categories');

const EXT_BY_TYPE = Object.fromEntries(`
  mp4 video/mp4|webm video/webm|mkv video/x-matroska video/matroska|mov video/quicktime|flv video/x-flv|avi video/x-msvideo video/avi|wmv video/x-ms-wmv|mpg video/mpeg|ts video/mp2t|3gp video/3gpp|m4v video/x-m4v|ogv video/ogg
  mp3 audio/mpeg audio/mp3|m4a audio/mp4 audio/x-m4a|ogg audio/ogg|opus audio/opus|wav audio/wav audio/x-wav audio/wave|flac audio/flac audio/x-flac|aac audio/aac audio/x-aac|wma audio/x-ms-wma|weba audio/webm
  jpg image/jpeg image/jpg|png image/png|gif image/gif|webp image/webp|svg image/svg+xml|avif image/avif|bmp image/bmp|tif image/tiff|heic image/heic|jxl image/jxl|ico image/x-icon image/vnd.microsoft.icon|psd image/vnd.adobe.photoshop
  pdf application/pdf application/x-pdf|epub application/epub+zip|mobi application/x-mobipocket-ebook|rtf application/rtf text/rtf|doc application/msword|xls application/vnd.ms-excel|ppt application/vnd.ms-powerpoint
  docx application/vnd.openxmlformats-officedocument.wordprocessingml.document|xlsx application/vnd.openxmlformats-officedocument.spreadsheetml.sheet|pptx application/vnd.openxmlformats-officedocument.presentationml.presentation
  odt application/vnd.oasis.opendocument.text|ods application/vnd.oasis.opendocument.spreadsheet|odp application/vnd.oasis.opendocument.presentation
  zip application/zip application/x-zip-compressed application/x-zip|7z application/x-7z-compressed|rar application/x-rar-compressed application/vnd.rar application/x-rar|gz application/gzip application/x-gzip|tar application/x-tar|bz2 application/x-bzip2|xz application/x-xz|zst application/zstd
  exe application/x-msdownload application/vnd.microsoft.portable-executable application/x-msdos-program application/x-dosexec|msi application/x-msi|apk application/vnd.android.package-archive|dmg application/x-apple-diskimage|iso application/x-iso9660-image|deb application/vnd.debian.binary-package application/x-debian-package|rpm application/x-rpm|jar application/java-archive
  torrent application/x-bittorrent|json application/json|html text/html|txt text/plain|csv text/csv|xml application/xml text/xml|md text/markdown`
  .trim().split(/[|\n]\s*/).flatMap((l) => { const [ext, ...types] = l.trim().split(' '); return types.map((t) => [t, ext]); }));

const extension = (n) => splitExt(n)[1].split('.').pop().toLowerCase();
const SCRIPT = /^(php\d?|aspx?|ashx|jsp|do|cgi|action)$/;
/** İçeriği bunlardan biriyse dosya odur. Zip ve gzip ise başka biçimlerin kabı olabilir (.whl, .3mf); onların uzantısına dokunulmaz. */
const CLEAR = new Set(['pdf', ...DEFAULT_CATEGORIES.filter((c) => ['video', 'music', 'images'].includes(c.id)).flatMap((c) => c.exts)]);
const OWN = /^(dat|bin|m4s|cmf[va]|insv|lrv|thm|360|tmp|part)$/; // başka bir programın kendi dosyası
/** Uzantısı yok ya da bir uzantı değil: "rapor", "surum 1.25", "Dizi.S01E05.WEB-DL" */
const bare = (ext) => !/^[a-z0-9]{1,8}$/.test(ext) || (/^\d+$/.test(ext) && !FILE_EXTS.has(ext));
/** Adın ne olduğu belli değilse true; öyleyse inen dosyanın içeriğine bakılır. */
const vague = (name) => { const e = extension(name); return !FILE_EXTS.has(e) && !PART.test(e) && !OWN.test(e); };
/** Ad türünü söylemiyorsa uzantıyı ekler: "indir.php" -> "indir.pdf", "Film.2023.x264" -> "Film.2023.x264.mp4". script: betik uzantısı dosyanın kendi adıdır. */
function withExt(name, ext, script) {
  const now = extension(name); if (!ext || now === ext || !vague(name)) return name;
  if (SCRIPT.test(now)) return script ? name : `${splitExt(name)[0]}.${ext}`;
  return bare(now) || CLEAR.has(ext) ? `${name}.${ext}` : name;
}

/** uzantı, dosyanın başındaki işaret, yeri */
const SIGNS = [
  ['pdf', '%PDF-'], ['rtf', '{\\rtf'], ['rar', 'Rar!\x1a\x07'], ['7z', '7z\xbc\xaf\x27\x1c'], ['bz2', 'BZh'], ['xz', '\xfd7zXZ\0'], ['zst', '\x28\xb5\x2f\xfd'], ['cab', 'MSCF\0\0\0\0'], ['tar', 'ustar', 257],
  ['png', '\x89PNG\r\n\x1a\n'], ['jpg', '\xff\xd8\xff'], ['gif', 'GIF8'], ['psd', '8BPS\0\x01'], ['tif', 'II*\0'], ['tif', 'MM\0*'], ['wav', 'WAVE', 8], ['avi', 'AVI ', 8], ['webp', 'WEBP', 8],
  ['mp3', 'ID3'], ['flac', 'fLaC'], ['ogg', 'OggS'], ['mid', 'MThd'], ['flv', 'FLV\x01'], ['wmv', '\x30\x26\xb2\x75\x8e\x66\xcf\x11'], ['mpg', '\0\0\x01\xba'], ['deb', '!<arch>\ndebian'], ['rpm', '\xed\xab\xee\xdb'],
];
const BRANDS = { 'M4A ': 'm4a', 'M4B ': 'm4b', 'qt  ': 'mov', heic: 'heic', heix: 'heic', mif1: 'heic', avif: 'avif', 'crx ': 'cr3', '3gp4': '3gp', '3gp5': '3gp' };
/** Dosyanın uzantısını içeriğinden bulur; tanımadığında boş döner. */
async function sniff(file) {
  const h = await fs.promises.open(file, 'r');
  try {
    const { size } = await h.stat(), read = async (at, n) => { const b = Buffer.alloc(Math.max(0, Math.min(n, size - at))); return b.subarray(0, at < 0 || !b.length ? 0 : (await h.read(b, 0, b.length, at)).bytesRead); };
    const b = await read(0, 4096), s = b.toString('latin1'), has = (x, at = 0) => s.startsWith(x, at);
    const sign = SIGNS.find(([, x, at]) => has(x, at) && (at !== 8 || has('RIFF'))); if (sign) return sign[0];
    if (has('ftyp', 4)) return BRANDS[s.slice(8, 12)] || 'mp4';
    if (has('\x1a\x45\xdf\xa3')) return s.slice(0, 100).includes('webm') ? 'webm' : 'mkv';
    if ([0, 188, 376, 564].every((i) => b[i] === 0x47)) return 'ts';
    if (/^d\d+:(announce|comment|created by|creation date|encoding)/.test(s)) return 'torrent';
    if (has('\x1f\x8b\x08')) { try { return zlib.gunzipSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 1 << 23 }).toString('latin1', 257, 262) === 'ustar' ? 'tar.gz' : 'gz'; } catch { return 'gz'; } }
    if (has('PK\x03\x04')) {
      const kind = /^mimetypeapplication\/(epub|vnd\.oasis\.opendocument\.(text|spreadsheet|presentation))/.exec(s.slice(30)); if (kind) return { text: 'odt', spreadsheet: 'ods', presentation: 'odp' }[kind[2]] || 'epub';
      const all = s + (await read(Math.max(0, size - 65536), 65536)).toString('latin1'); // içindekiler listesi sondadır
      return (/word\/document|xl\/workbook|ppt\/presentation|AndroidManifest\.xml|META-INF\/MANIFEST\.MF/.exec(all) || []).map((x) => ({ w: 'docx', x: 'xlsx', p: 'pptx', A: 'apk', M: 'jar' })[x[0]])[0] || 'zip';
    }
    if (has('MZ') && b.length > 64) { const p = b.readUInt32LE(60), pe = await read(p, 24); return pe.length === 24 && pe.toString('latin1', 0, 4) === 'PE\0\0' ? (pe.readUInt16LE(22) & 0x2000 ? 'dll' : 'exe') : ''; }
    if (has('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1') && b.length > 512) { // eski Office ve MSI: dizin bölümündeki adlar
      const d = (await read((b.readUInt32LE(48) + 1) * 2 ** Math.min(12, b.readUInt16LE(30)), 4096)), n = d.toString('utf16le');
      return n.includes('WordDocument') ? 'doc' : n.includes('Workbook') ? 'xls' : n.includes('PowerPoint Document') ? 'ppt' : d.includes(Buffer.from('84100c0000000000c000000000000046', 'hex')) ? 'msi' : '';
    }
    if (/^(CD001|BEA01)/.test((await read(32769, 5)).toString('latin1'))) return 'iso';
    return (await read(size - 512, 4)).toString('latin1') === 'koly' ? 'dmg' : '';
  } finally { await h.close(); }
}

const COMMON = /^(videoplayback|video|audio|master|index|playlist|chunklist|manifest|stream|file|dosya|download|indir|source|original|default|main|output|movie|clip|media|final|web|mobile|hls|avc|aac|low|mid|high|medium|fhd|uhd|baseline|encoded)\d{0,4}$/i;
const WORD = /^\d{0,4}(?:\p{Lu}{3,}|(?=\p{L}{3})\p{Lu}*\p{Ll}+(?:\p{Lu}+\p{Ll}{2,})*|\p{Lo}{2,})\d{0,4}$/u, UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;
/** Sunucunun kendi verdiği, bir şey anlatmayan ad mı ("1797077923477_jfj6bdb7xvgyez15", "master", "x7k_720p")? İçinde okunur tek bir sözcük varsa değildir. */
const dull = (stem) => !(stem.normalize('NFC').replace(UUID, ' ').match(/[\p{L}\p{N}]+/gu) || []).some((p) => /^s\d+e\d+$/i.test(p) || (WORD.test(p) && !COMMON.test(p) && !/^[\da-f]{8,}$/i.test(p)));

module.exports = { EXT_BY_TYPE, extension, vague, dull, withExt, sniff };
