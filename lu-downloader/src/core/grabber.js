'use strict';
const { request, readBody, parseHead, decompress } = require('./http');
const { LuError } = require('./util');
const MAX_HTML = 5 * 1024 * 1024, MAX_LINKS = 20000;

const NAMED = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' };
const decode = (s) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(amp|quot|apos|lt|gt|nbsp));/gi, (_, h, d, n) => (n ? NAMED[n.toLowerCase()] : String.fromCodePoint(parseInt(h || d, h ? 16 : 10) % 0x110000)));
/** srcset içindeki en büyük resim: "a.jpg 1024w, a-300.jpg 300w" ya da "a.jpg, a2.jpg 2x". Adresin içinde virgül olabilir. */
function largest(v) {
  let best = '', top = -1;
  for (const part of v.slice(0, 65536).split(/,\s+|(?<=\s\d{1,6}(?:\.\d{1,4})?[wxh]),/)) { const [u, n] = part.trim().split(/\s+/), x = parseFloat(n) || 1; if (u && x > top) { best = u; top = x; } }
  return best;
}

/** Yorumları ve betikleri atar; kapanmayan yorum ya da betik, tarayıcıdaki gibi sayfanın sonuna kadar sürer. */
function strip(html) {
  const open = /<!--|<script\b/gi, close = /<\/script\b/gi; let out = '', at = 0;
  for (let m; (m = open.exec(html)); open.lastIndex = at) {
    out += html.slice(at, m.index);
    if (m[0] === '<!--') { const e = html.indexOf('-->', m.index + 4); at = e < 0 ? html.length : e + 3; }
    else { close.lastIndex = m.index; const c = close.exec(html); at = c ? c.index : html.length; }
  }
  return out + html.slice(at);
}

/**
 * HTML içindeki bağlantı ve kaynakları mutlak adrese çevirir.
 * Ana süreçte çalışır: ifadeler, bilerek bozulmuş bir sayfada bile süre sayfa boyuyla orantılı kalacak biçimde yazıldı.
 */
function parsePage(html, base) {
  const links = new Set(), assets = new Set();
  let root = base, based = false;
  const add = (set, v) => {
    if (v.length > 8192) return;
    try {
      const u = new URL(decode(v.trim()), root);
      if (/^(https?|ftp|magnet):$/.test(u.protocol)) { u.hash = ''; set.add(u.href); }
    } catch {}
  };
  const body = strip(html);
  for (const tag of body.slice(0, body.lastIndexOf('>') + 1).matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    if (links.size + assets.size >= MAX_LINKS) break;
    const el = tag[1].toLowerCase(), og = el === 'meta' && /og:(image|video|audio)/i.test(tag[2]);
    for (const a of tag[2].matchAll(/(?<![\w:-])([\w:-]{1,40})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const k = a[1].toLowerCase(), v = a[2] ?? a[3] ?? a[4] ?? '';
      if (k === 'href' && el === 'base') { if (!based && v.length < 4096) { try { root = new URL(decode(v.trim()), base).href; based = true; } catch {} } }
      else if (k === 'href' && (el === 'a' || el === 'area')) add(links, v);
      else if ((k === 'src' || k === 'data-src' || k === 'poster') && el !== 'iframe' && el !== 'script') add(assets, v);
      else if (k === 'srcset' || k === 'data-srcset') { const best = largest(v); if (best) add(assets, best); }
      else if (k === 'content' && og && /^https?:/.test(v)) add(assets, v);
    }
  }
  return { links: [...links], assets: [...assets] };
}

/** Sayfanın yazısı: sunucunun ya da sayfanın söylediği kodlamayla (eski Türkçe siteler windows-1254 kullanır), sıkıştırılmışsa açılarak. */
async function pageText(res, url) {
  const { decode: zip } = parseHead(res, url, url), body = zip.length ? decompress(res, zip) : res;
  try {
    const b = await readBody(body, { max: MAX_HTML, cut: true, idle: 15000, total: 60000 });
    const name = (/charset\s*=\s*["']?([\w-]+)/i.exec(res.headers['content-type'] || '') || /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(b.toString('latin1', 0, 4096)) || [])[1];
    try { return new TextDecoder(name || 'utf-8').decode(b); } catch { return b.toString('utf8'); }
  } finally { res.destroy(); }
}

/** Bir siteyi verilen derinliğe kadar gezip indirilebilir dosyaları toplar. */
async function grab({ url, depth = 0, maxPages = 60 }, httpOptions, onProgress = () => {}, signal) {
  const start = new URL(url);
  const files = new Set(), seen = new Set([start.href]);
  let level = [start.href], pages = 0;
  // "/surum/1.2" gibi bir yol dosya değil sayfadır; ".001" ise bölünmüş arşivin parçası olabilir.
  const isPage = (u) => { const m = /\.([a-z0-9]{1,8})$/i.exec(new URL(u).pathname); return !m || /^([xsp]?html?|php\d?|aspx?|jspx?|cgi|cfm|do|action|pl|\d{1,2})$/i.test(m[1]); };
  const bare = (h) => h.replace(/^www\./, ''), hosts = new Set([bare(start.host)]); // site.com, www.site.com'a yönlendirebilir
  let firstError = null;
  for (let d = 0; d <= Math.min(3, depth) && level.length && pages < maxPages; d++) {
    const next = [];
    const batch = level.slice(0, maxPages - pages);
    let i = 0;
    const worker = async () => {
      while (i < batch.length && !(signal && signal.aborted)) {
        const page = batch[i++];
        try {
          const { res, url: final } = await request(page, { ...httpOptions, through: false, signal, headers: { ...httpOptions.headers, Accept: 'text/html,*/*' }, timeout: 15000 });
          if (res.statusCode >= 400 || final.length > 8192) { res.destroy(); throw new LuError('http', `HTTP ${res.statusCode}`, { status: res.statusCode, fatal: true }); }
          if (page === start.href) hosts.add(bare(new URL(final).host));
          if (!/html|xml/.test(res.headers['content-type'] || 'html')) { files.add(final); res.destroy(); continue; }
          const { links, assets } = parsePage(await pageText(res, final), final);
          assets.forEach((a) => files.add(a));
          for (const l of links) {
            if (l.startsWith('magnet:') || !isPage(l)) files.add(l);
            else if (!seen.has(l) && hosts.has(bare(new URL(l).host))) { seen.add(l); next.push(l); }
          }
        } catch (e) { firstError = firstError || e; }
        pages++;
        onProgress({ pages, files: files.size });
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    level = next;
  }
  if (!files.size && firstError && pages <= 1) throw firstError;
  return { pages, files: [...files].slice(0, 5000) };
}

module.exports = { grab, parsePage };
