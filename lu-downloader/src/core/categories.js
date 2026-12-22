'use strict';
const path = require('path');

const x = (s) => s.split(' ');
const DEFAULT_CATEGORIES = [
  { id: 'video', name: 'Video', dir: 'Video', hosts: [], exts: x('mp4 mkv webm avi mov wmv flv m4v mpg mpeg 3gp ts m2ts vob ogv srt ass') },
  { id: 'music', name: 'Müzik', dir: 'Müzik', hosts: [], exts: x('mp3 m4a flac wav ogg opus aac wma aiff mid midi') },
  { id: 'documents', name: 'Belgeler', dir: 'Belgeler', hosts: [], exts: x('pdf doc docx xls xlsx ppt pptx odt ods odp txt rtf csv epub mobi azw3 djvu md') },
  { id: 'archives', name: 'Arşivler', dir: 'Arşivler', hosts: [], exts: x('zip rar 7z tar gz tgz bz2 xz zst cab r00 r01 001') },
  { id: 'programs', name: 'Programlar', dir: 'Programlar', hosts: [], exts: x('exe msi msix appx apk dmg pkg deb rpm appimage jar iso img vhd') },
  { id: 'images', name: 'Görseller', dir: 'Görseller', hosts: [], exts: x('jpg jpeg png gif webp avif svg bmp tif tiff psd heic ico raw') },
  { id: 'torrents', name: 'Torrent', dir: 'Torrent', hosts: [], exts: x('torrent') },
  { id: 'other', name: 'Diğer', dir: 'Diğer', hosts: [], exts: [] },
];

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
  const byExt = e && cats.find((c) => c.exts.includes(e));
  if (byExt) return byExt.id;
  const t = (type || '').split('/')[0];
  const map = { video: 'video', audio: 'music', image: 'images' };
  if (map[t] && cats.some((c) => c.id === map[t])) return map[t];
  return cats.some((c) => c.id === 'other') ? 'other' : cats[cats.length - 1].id;
}

module.exports = { DEFAULT_CATEGORIES, FILE_EXTS, categorize, extOf, hostMatches };
