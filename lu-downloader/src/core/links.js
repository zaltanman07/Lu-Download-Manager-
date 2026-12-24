'use strict';
const { trimEnd, sanitizeName } = require('./util');
const MAX_URL = 65536;

// Adresin bittiği yer: boşluk, her türlü tırnak ("dosya.zip’i indir"), Çince ve Japonca noktalama
const URL_RE = /(?<![a-z\d])(?:(?:https?|ftps?):\/\/|magnet:\?)[^\s<>"'`“”„‘’‚«»‹›、。，；！？（）【】「」『』《》\u0000-\u001f]+/gi;
const TAG = /\[(?=\/[a-z]{1,12}\]|(?:url|img|link|code|quote|spoiler|hide|video|media|attach)[=\]])/gi, NEXT = '(?=(?:https?|ftps?):\\/\\/|magnet:\\?)';
const JOINED = new RegExp(`[,;|]${NEXT}|[\\p{L}\\p{N}](?=https?:\\/\\/)`, 'giu'), WRAPPED = new RegExp(`[([{]${NEXT}`, 'gi');
/** Metni ayıklamaya hazırlar: görünmez işaretler silinir, JSON'daki \/ ve forumlardaki hxxp düzelir, boşluksuz yazılmış adresler ve [url] etiketleri ayrılır. */
const tidy = (s) => s.replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '').replace(/\\\//g, '/').replace(/\\[nrt](?=\W|https?:|$)/g, ' ')
  .replace(/h(?:xx|\*\*)p(?=s?:\/\/)/gi, 'http').replace(TAG, '\n[').replace(WRAPPED, '\n$&').replace(JOINED, '$& ');
/** Adresi saran işaretin kapandığı yerde keser: [url=ADRES]ad, (ADRES)metin, _ADRES_ */
function inner(s, before) {
  const pair = /\[\w{1,8}=$/.test(before) ? '[]' : { '(': '()', '[': '[]', '{': '{}' }[before.at(-1)];
  if (pair) for (let i = 0, deep = 0; i < s.length; i++) { if (s[i] === pair[0]) deep++; else if (s[i] === pair[1] && !deep--) return s.slice(0, i); }
  return before.endsWith('_') ? trimEnd(s, '_') : s;
}

const MEDIA_HOSTS = /(^|\.)(youtube(-nocookie)?\.com|youtu\.be|vimeo\.com|dailymotion\.com|twitch\.tv|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|reddit\.com|soundcloud\.com|bilibili\.com|streamable\.com|izlesene\.com|rumble\.com|odysee\.com|bandcamp\.com|mixcloud\.com|ok\.ru|vk\.com)$/i;

function cleanUrl(raw) {
  if (raw.length > MAX_URL) return null;
  let s = trimEnd(raw.replace(/&amp;/g, '&'), '.,;:!?…*|~\\');
  // Metin içinde "(https://...)" gibi sarılmış adreslerin sondaki parantezini at.
  for (const [o, c] of ['()', '[]', '{}']) {
    for (let extra = s.split(c).length - s.split(o).length; extra > 0 && s.endsWith(c); extra--) s = trimEnd(s.slice(0, -1), '.,;:!?');
  }
  return exactUrl(s);
}
/** Yalnızca dosya veren adresler: buradan web sayfası gelirse istenen o değildir. */
const FILE_HOSTS = /(^|\.)(drive\.usercontent\.google|dropboxusercontent)\.com$/i;
/** Google Drive dosya başına indirme kotası tutar; kota gelen değil istenen baytla dolabilir, çok bağlantı ise parçaları bölüşürken gelenden fazlasını ister. Tarayıcı gibi tek bağlantı kullanılır (ölçülen: 113 MB/sn). */
const SOLO_HOSTS = /(^|\.)drive(\.usercontent)?\.google\.com$/i;
/** Paylaşım sayfası yerine dosyanın kendisi: Google Drive'ın "görüntüle" bağlantısı ("virüs taraması uyarısı" sayfası da atlanır) ve Dropbox'ınki. */
function shared(u) {
  const q = u.searchParams;
  if (/^(drive|docs)\.google\.com$/.test(u.hostname)) {
    const id = (/^\/(?:a\/[^/]+\/)?file\/(?:u\/\d+\/)?d\/([\w-]{10,})/.exec(u.pathname) || [])[1] || (/^\/(?:u\/\d+\/)?(?:open|uc)$/.test(u.pathname) && /^[\w-]{10,}$/.test(q.get('id') || '') && q.get('id')), key = q.get('resourcekey');
    if (id) return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t${key ? '&resourcekey=' + encodeURIComponent(key) : ''}`;
  }
  if (u.hostname === 'drive.usercontent.google.com' && q.has('id') && !q.has('confirm')) q.set('confirm', 't');
  if (/^(www\.)?dropbox\.com$/.test(u.hostname) && /^\/(s|scl)\//.test(u.pathname) && q.get('dl') !== '1' && !q.has('raw')) q.set('dl', '1');
  return u.href;
}
/** Tek başına verilen adres: sonundaki işaretlere dokunulmaz, yalnızca geçerliliği denetlenir. */
function exactUrl(s) {
  if (s.length > MAX_URL) return null;
  if (/^magnet:/i.test(s)) return /xt=urn:bt(ih|mh):/i.test(s) ? s : null;
  try { return shared(new URL(s)); } catch { return null; }
}

/** Metin ve (varsa) panodaki HTML içinden bütün bağlantıları çıkarır. */
function extractLinks(text = '', html = '') {
  const out = new Map();
  const add = (raw) => { const u = cleanUrl(raw); if (u) out.set(u.replace(/#.*$/, ''), u); };
  const all = tidy(String(text)); for (const m of all.matchAll(URL_RE)) add(inner(m[0], all.slice(Math.max(0, m.index - 10), m.index)));
  for (const m of String(html).matchAll(/(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const v = (m[1] || m[2] || '').trim();
    if (/^(https?|ftps?):\/\/|^magnet:/i.test(v)) add(v);
  }
  return [...out.values()];
}

/** IDM'in dışa aktardığı liste (.ef2): "<" ile ">" arasında adres, geldiği sayfa, çerez ve tarayıcı. */
function readEf2(text) {
  const out = []; let it = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim(), m = /^(referer|cookie|user-agent)\s*:\s*(\S.*)$/i.exec(l);
    if (l === '<') it = {}; else if (l === '>') { if (it && it.url) out.push(it); it = null; }
    else if (it && m) it[m[1].toLowerCase()] = m[2]; else if (it && !it.url && /^(https?|ftps?):\/\//i.test(l)) it.url = exactUrl(l);
  }
  return out;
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

module.exports = { readEf2, exactUrl, withScheme, extractLinks, patternIn, expandPattern, kindOf, magnetName, cleanUrl, MEDIA_HOSTS, FILE_HOSTS, SOLO_HOSTS };
