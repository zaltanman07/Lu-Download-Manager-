'use strict';
const { trimEnd, sanitizeName } = require('./util');
const MAX_URL = 65536;

const URL_RE = /\b(?:https?|ftps?):\/\/[^\s<>"'`\u0000-\u001f]+|magnet:\?[^\s<>"'`]+/gi;

const MEDIA_HOSTS = /(^|\.)(youtube(-nocookie)?\.com|youtu\.be|vimeo\.com|dailymotion\.com|twitch\.tv|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|reddit\.com|soundcloud\.com|bilibili\.com|streamable\.com|izlesene\.com|rumble\.com|odysee\.com|bandcamp\.com|mixcloud\.com|ok\.ru|vk\.com)$/i;

function cleanUrl(raw) {
  if (raw.length > MAX_URL) return null;
  let s = trimEnd(raw.replace(/&amp;/g, '&'), '.,;:!?…');
  // Metin içinde "(https://...)" gibi sarılmış adreslerin sondaki parantezini at.
  for (const [o, c] of ['()', '[]', '{}']) {
    for (let extra = s.split(c).length - s.split(o).length; extra > 0 && s.endsWith(c); extra--) s = trimEnd(s.slice(0, -1), '.,;:!?');
  }
  return exactUrl(s);
}
/** Tek başına verilen adres: sonundaki işaretlere dokunulmaz, yalnızca geçerliliği denetlenir. */
function exactUrl(s) {
  if (s.length > MAX_URL) return null;
  if (/^magnet:/i.test(s)) return /xt=urn:bt(ih|mh):/i.test(s) ? s : null;
  try { return new URL(s).href; } catch { return null; }
}

/** Metin ve (varsa) panodaki HTML içinden bütün bağlantıları çıkarır. */
function extractLinks(text = '', html = '') {
  const out = new Map();
  const add = (raw) => { const u = cleanUrl(raw); if (u) out.set(u.replace(/#.*$/, ''), u); };
  for (const m of String(text).match(URL_RE) || []) add(m);
  for (const m of String(html).matchAll(/(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const v = (m[1] || m[2] || '').trim();
    if (/^(https?|ftps?):\/\/|^magnet:/i.test(v)) add(v);
  }
  return [...out.values()];
}

const STEP = /\[(\d+)-(\d+)(?::(\d+))?\]|\[([a-z])-([a-z])\]|\[([A-Z])-([A-Z])\]|\{([^{}]*)\}/g;
/** Metindeki ilk kalıp: dosya[01-20].zip, [a-e], {bir,iki} */
function patternIn(s) {
  if (s.length <= 4096) for (const m of s.matchAll(STEP)) if (m[8] === undefined || m[8].includes(',')) return m;
  return null;
}
/** Kalıpları açar. */
function expandPattern(pattern, limit = 5000) {
  let list = [pattern];
  for (;;) {
    const m = patternIn(list[0]);
    if (!m) break;
    let vals = [];
    if (m[1] !== undefined) {
      const a = Number(m[1]), b = Number(m[2]), inc = Math.max(1, Number(m[3]) || 1), w = m[1].length;
      if (Math.abs(b - a) / inc > limit) return [];
      for (let i = a; a <= b ? i <= b : i >= b; i += a <= b ? inc : -inc) vals.push(String(i).padStart(m[1].startsWith('0') ? w : 1, '0'));
    } else if (m[8] !== undefined) vals = m[8].split(',').map((s) => s.trim());
    else {
      const a = (m[4] || m[6]).charCodeAt(0), b = (m[5] || m[7]).charCodeAt(0);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) vals.push(String.fromCharCode(i));
    }
    if (list.length * vals.length > limit) return [];
    list = list.flatMap((s) => vals.map((v) => s.slice(0, m.index) + v + s.slice(m.index + m[0].length)));
  }
  return list;
}

/** Magnet bağlantısının içinde yazan ad; yoksa boş. */
function magnetName(url) {
  const m = /^magnet:/i.test(url) && /[?&]dn=([^&]+)/i.exec(url);
  try { return m ? sanitizeName(decodeURIComponent(m[1].replace(/\+/g, ' '))) : ''; } catch { return ''; }
}

function kindOf(url) {
  if (/^magnet:/i.test(url)) return 'torrent';
  let u; try { u = new URL(url); } catch { return null; }
  if (/^ftps?:$/.test(u.protocol)) return 'ftp';
  if (!/^https?:$/.test(u.protocol)) return null;
  if (/\.torrent$/i.test(u.pathname)) return 'torrent';
  if (/\.(m3u8|mpd)$/i.test(u.pathname) || MEDIA_HOSTS.test(u.hostname)) return 'media';
  return 'http';
}

/** Elle yazılan "site.com/dosya.zip" satırına adres türünü ekler. Yerel adresler ve özel bağlantı noktaları http sayılır. */
function withScheme(line) {
  const m = /^((?:\d{1,3}\.){3}\d{1,3}|localhost|(?:[\p{L}\p{N}-]+\.)+\p{L}{2,})(:\d+)?\/\S+$/iu.exec(line);
  return !m ? line : (m[2] || /^(localhost|[\d.]+)$/i.test(m[1]) ? 'http://' : 'https://') + line;
}

module.exports = { exactUrl, withScheme, extractLinks, patternIn, expandPattern, kindOf, magnetName, cleanUrl, MEDIA_HOSTS };
