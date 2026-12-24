'use strict';
// Altyazı: okuma, dili tanıma, kesite göre kaydırma ve her oynatıcının açtığı .srt biçiminde yazma.
const { request, readBody } = require('./http');

/** Seçilebilen diller ve sitelerin kullandığı üç harfli kodları. */
const CODES = {
  tr: 'tur', en: 'eng', de: 'ger deu', fr: 'fre fra', es: 'spa', it: 'ita', pt: 'por', ru: 'rus', ar: 'ara', az: 'aze', fa: 'per fas', ku: 'kur', nl: 'dut nld', pl: 'pol', uk: 'ukr',
  el: 'gre ell', bg: 'bul', ro: 'rum ron', sr: 'srp', hr: 'hrv', bs: 'bos', sq: 'alb sqi', hu: 'hun', cs: 'cze ces', sv: 'swe', da: 'dan', no: 'nor', fi: 'fin', he: 'heb', hi: 'hin', id: 'ind', ja: 'jpn', ko: 'kor', zh: 'chi zho',
};
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
const nameIn = (code, locale) => { try { return new Intl.DisplayNames([locale], { type: 'language' }).of(code); } catch { return code; } };
const KNOWN = new Map(); // ad ya da kod -> iki harfli kod: türkçe, turkish, turkce, tur, tr
/** Dilin yazılabileceği bütün biçimler; ilki iki harfli kodudur. */
const aliases = (code) => [...new Set([code.toLowerCase().replace(/_/g, '-'), ...(Object.hasOwn(CODES, code) ? CODES[code] : '').split(' '), ...['tr', 'en', code].flatMap((l) => { const n = nameIn(code, l).toLowerCase().split(' ')[0]; return [n, plain(n)]; })])].filter(Boolean); // "azerbaycan dili" -> azerbaycan
for (const code of Object.keys(CODES)) for (const a of aliases(code)) if (!KNOWN.has(a)) KNOWN.set(a, code);

/** Kod, ad ya da dosya adından dili bulur: "tr-TR", "Türkçe [CC]", "film_tur.vtt". Bulamazsa boş döner. */
function langOf(...from) {
  for (const s of from) {
    const w = String(s || '').toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    for (const x of w) { const c = KNOWN.get(x) || KNOWN.get(plain(x)); if (c) return c; }
  }
  return '';
}

/** Eski Türkçe .srt dosyaları UTF-8 değil Windows kodlamasındadır. */
function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1254').decode(buf); }
}

const STAMP = '(?:(\\d{1,3}):)?(\\d{1,2}):(\\d{2})(?:[.,](\\d{1,3}))?', ARROW = new RegExp(`^\\s*${STAMP}\\s*-->\\s*${STAMP}`);
const at = (h, m, s, f) => (Number(h || 0) * 3600 + Number(m) * 60 + Number(s)) * 1000 + Number(String(f || 0).padEnd(3, '0'));
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', lrm: '', rlm: '' };
/** Eğik, kalın ve altı çizili dışındaki işaretleri atar. */
const bare = (s) => s.replace(/<(?!\/?[ibu]>)[^<>]{0,200}>/gi, '').replace(/\{\\[^{}]{0,200}\}/g, '').replace(/&(amp|lt|gt|quot|nbsp|lrm|rlm);/g, (_, k) => ENTITY[k]).trim();

/** VTT, SRT ya da ASS altyazıyı satırlara çevirir: [{ from, to, text }], milisaniye. Altyazı değilse boş liste döner. */
function parse(text) {
  const out = [], lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/), spoken = /<\d\d:\d\d[\d:.]*><c/.test(text);
  if (/^[ \t]*Dialogue:/m.test(text)) {
    for (const l of lines) {
      const m = /^\s*Dialogue:\s*[^,]*,\s*(\d+):(\d\d):(\d\d)\.(\d\d),\s*(\d+):(\d\d):(\d\d)\.(\d\d),(?:[^,]*,){6}(.*)$/.exec(l); if (!m) continue;
      const t = m[9].replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ').split('\n').map(bare).filter(Boolean).join('\n');
      if (t && !/\{[^{}]*\\p[1-9]/.test(m[9])) out.push({ from: at(...m.slice(1, 5)), to: at(...m.slice(5, 9)), text: t }); // \p1: yazı değil çizim
    }
    return out.sort((a, b) => a.from - b.from);
  }
  let c = null;
  for (const l of lines) {
    const m = ARROW.exec(l);
    if (m) { if (c && c.lines.length > 1 && /^\d+$/.test(c.lines.at(-1))) c.lines.pop(); out.push((c = { from: at(...m.slice(1, 5)), to: at(...m.slice(5, 9)), lines: [] })); }
    else if (l === '') { if (c && c.lines.length) c = null; }
    else if (c) { const t = bare(l); if (t) c.lines.push(t); }
  }
  // Konuşmadan çıkarılan altyazı kayan yazıdır: her satır bir sonrakinin üstünde yeniden gelir.
  let last = '';
  return out.flatMap(({ from, to, lines: w }) => {
    if (spoken) { if (to - from < 50) return []; const prev = last; last = w.at(-1) || ''; w = w.filter((x) => x !== prev); }
    return w.length && to > from ? [{ from, to, text: w.join('\n') }] : [];
  });
}
/** Önizleme görsellerinin zaman çizelgesi de .vtt'dir; satırlarında yazı değil resim adresi vardır. */
const images = (cues) => cues.filter((c) => /#xywh=|\.(jpe?g|png|webp)\b/i.test(c.text)).length > cues.length / 2;

/** Videonun yalnızca bir kesiti indiyse altyazı da kesite göre kaydırılır. */
const cut = (cues, from, to) => cues.filter((c) => c.to > from && c.from < to).map((c) => ({ ...c, from: Math.max(0, c.from - from), to: Math.min(c.to, to) - from }));
function write(cues) {
  const t = (ms) => { const n = Math.round(ms), p = (v, w = 2) => String(v).padStart(w, '0'); return `${p(Math.floor(n / 36e5))}:${p(Math.floor(n / 6e4) % 60)}:${p(Math.floor(n / 1000) % 60)},${p(n % 1000, 3)}`; };
  return '\ufeff' + cues.map((c, i) => `${i + 1}\r\n${t(c.from)} --> ${t(c.to)}\r\n${c.text.replace(/\n/g, '\r\n')}\r\n`).join('\r\n'); // eski oynatıcılar UTF-8'i baştaki işaretten tanır
}
/** Dili yazmayan altyazının dili: Türkçeye özgü harfler ya da İngilizcenin en sık sözcükleri. */
function guess(cues) {
  const w = cues.slice(0, 400).map((c) => c.text.replace(/<[^<>]{0,200}>/g, '')).join(' ').toLowerCase().match(/\p{L}+/gu) || [], share = (f) => w.filter(f).length / w.length;
  if (w.length < 5) return '';
  if (share((x) => /[ğşı]/.test(x)) > 0.04 && share((x) => /ə/.test(x)) < 0.02) return 'tr';
  return share((x) => ['the', 'you', 'and', 'to', 'is', 'what', 'it', 'i'].includes(x)) > 0.08 && share((x) => /[^a-z]/.test(x)) < 0.05 ? 'en' : '';
}
/** said: sitenin söylediği dil. Dili yazılmamış Türkçe altyazıya kimi oynatıcılar İngilizce der; içeriği belliyse ona bakılır. */
const settle = (said, cues) => { const g = said && said !== 'en' ? '' : guess(cues); return g === 'tr' ? g : said || g; };

const MAX = 5 * 2 ** 20;
/** Tarayıcının gönderdiği altyazı bilgisini ayıklar. text: sayfanın kendi içinde duran altyazı (blob adresi). */
function cleanTracks(list) {
  const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : ''); let room = MAX;
  return (Array.isArray(list) ? list : []).filter((t) => t && typeof t === 'object').slice(0, 12)
    .map((t) => ({ lang: s(t.lang, 40), name: s(t.name, 80), ...(typeof t.text === 'string' && t.text ? { text: t.text } : { url: s(t.url, 8192), ...(/^[\x20-\x7e]{1,16000}$/.test(t.cookie) ? { cookie: t.cookie } : {}) }) }))
    .filter((t) => (t.text ? (room -= t.text.length) > 0 : /^https?:/i.test(t.url)));
}
/**
 * Tarayıcının sayfada gördüğü altyazılardan istenen dillerdekileri indirir: [{ lang, name, text }].
 * Yayının birkaç saniyelik altyazı parçaları (X-TIMESTAMP-MAP) alınmaz. İstenen dil yoksa dili bilinmeyen tek altyazı alınır.
 */
async function fetchTracks(tracks, langs, options) {
  const all = (await Promise.all(tracks.map(async (t) => {
    try {
      let text = t.text;
      if (!text) {
        const { res } = await request(t.url, { ...options, headers: { ...options.headers, ...(t.cookie ? { Cookie: t.cookie } : {}) }, timeout: 10000 });
        if (res.statusCode >= 400) { res.destroy(); return null; }
        text = decode(await readBody(res, { max: MAX, idle: 10000, total: 20000 }));
      }
      const cues = /X-TIMESTAMP-MAP/.test(text) ? [] : parse(text); if (!cues.length || images(cues)) return null;
      let file = t.url ? new URL(t.url).pathname.split('/').pop() : ''; try { file = decodeURIComponent(file); } catch {}
      return { lang: settle(langOf(t.name, t.lang), cues) || langOf(file.replace(/\.\w+$/, '').split(/[^\p{L}]+/u).pop()), name: t.name, text: write(cues) };
    } catch { return null; }
  }))).filter(Boolean);
  const out = langs.map((l) => all.find((t) => t.lang === l)).filter(Boolean);
  if (!out.length) { const free = all.filter((t) => !t.lang); if (free.length === 1) out.push(free[0]); }
  return out;
}

module.exports = { CODES, KNOWN, aliases, langOf, decode, parse, images, cut, write, guess, settle, cleanTracks, fetchTracks, nameIn };
