'use strict';
const { request } = require('./http');
const MAX_HTML = 5 * 1024 * 1024;

function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) % 0x110000))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d) % 0x110000)).replace(/&quot;/g, '"');
}

/** HTML içindeki bağlantı ve kaynakları mutlak adrese çevirir. */
function parsePage(html, base) {
  const links = new Set(), assets = new Set();
  const b = /<base[^>]+href\s*=\s*["']?([^"'\s>]+)/i.exec(html);
  let root = base;
  if (b) { try { root = new URL(decode(b[1]), base).href; } catch {} }
  const add = (set, v) => {
    try {
      const u = new URL(decode(v.trim()), root);
      if (/^(https?|ftp|magnet):$/.test(u.protocol)) { u.hash = ''; set.add(u.href); }
    } catch {}
  };
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => (/^<script[^>]+src=/i.test(m) ? m.slice(0, m.indexOf('>') + 1) : ''));
  for (const tag of body.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const el = tag[1].toLowerCase();
    for (const a of tag[2].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const k = a[1].toLowerCase(), v = a[2] ?? a[3] ?? a[4] ?? '';
      if (k === 'href' && (el === 'a' || el === 'area')) add(links, v);
      else if ((k === 'src' || k === 'data-src' || k === 'poster') && el !== 'iframe' && el !== 'script') add(assets, v);
      else if (k === 'srcset') { const best = v.split(/,\s+/).pop().trim().split(/\s+/)[0]; if (best) add(assets, best); }
      else if (k === 'content' && /og:(image|video|audio)/i.test(tag[2]) && /^https?:/.test(v)) add(assets, v);
    }
  }
  return { links: [...links], assets: [...assets] };
}

/** Bir siteyi verilen derinliğe kadar gezip indirilebilir dosyaları toplar. */
async function grab({ url, depth = 0, maxPages = 60 }, httpOptions, onProgress = () => {}, signal) {
  const start = new URL(url);
  const files = new Set(), seen = new Set([start.href]);
  let level = [start.href], pages = 0;
  const isPage = (u) => { const m = /\.([a-z0-9]{1,8})$/i.exec(new URL(u).pathname); return !m || /^(html?|php|aspx?|jsp|cgi)$/i.test(m[1]); };
  let firstError = null;
  for (let d = 0; d <= Math.min(3, depth) && level.length && pages < maxPages; d++) {
    const next = [];
    const batch = level.slice(0, maxPages - pages);
    let i = 0;
    const worker = async () => {
      while (i < batch.length && !(signal && signal.aborted)) {
        const page = batch[i++];
        try {
          const { res, url: final } = await request(page, { ...httpOptions, signal, headers: { ...httpOptions.headers, Accept: 'text/html,*/*' }, timeout: 15000 });
          if (res.statusCode >= 400) { res.destroy(); throw new Error(`HTTP ${res.statusCode}`); }
          if (!/html|xml/.test(res.headers['content-type'] || 'html')) { files.add(final); res.destroy(); continue; }
          const parts = []; let n = 0;
          for await (const c of res) { n += c.length; parts.push(c); if (n > MAX_HTML) { res.destroy(); break; } }
          const { links, assets } = parsePage(Buffer.concat(parts).toString('utf8'), final);
          assets.forEach((a) => files.add(a));
          for (const l of links) {
            if (l.startsWith('magnet:') || !isPage(l)) files.add(l);
            else if (!seen.has(l) && new URL(l).host === start.host) { seen.add(l); next.push(l); }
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
