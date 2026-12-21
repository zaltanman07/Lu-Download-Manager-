'use strict';
const http = require('http');
const https = require('https');
const path = require('path');
const crypto = require('crypto');
const { HttpProxyAgent } = require('http-proxy-agent');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { SocksProxyAgent } = require('socks-proxy-agent');
const { LuError, sanitizeName } = require('./util');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const agentCache = new Map();
function agentFor(protocol, proxy) {
  const key = protocol + '|' + (proxy || '');
  let a = agentCache.get(key);
  if (!a) {
    const opts = { keepAlive: true, keepAliveMsecs: 5000, maxSockets: Infinity, maxFreeSockets: 32, scheduling: 'lifo' };
    if (!proxy) a = protocol === 'https:' ? new https.Agent(opts) : new http.Agent(opts);
    else if (/^socks/i.test(proxy)) a = new SocksProxyAgent(proxy, opts);
    else a = protocol === 'https:' ? new HttpsProxyAgent(proxy, opts) : new HttpProxyAgent(proxy, opts);
    agentCache.set(key, a);
  }
  return a;
}

function once(url, { method = 'GET', headers, proxy, signal, timeout = 30000 }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    let agent;
    try { agent = agentFor(u.protocol, proxy); }
    catch { return reject(new LuError('proxy', 'proxy', { fatal: true })); }
    const req = mod.request(u, { method, headers, agent, signal });
    const timer = setTimeout(() => req.destroy(new LuError('timeout')), timeout);
    req.on('response', (res) => { clearTimeout(timer); res.on('error', () => {}); resolve(res); });
    req.on('error', (e) => {
      clearTimeout(timer);
      reject(signal && signal.aborted ? new LuError('aborted') : e);
    });
    req.end();
  });
}

/** Chromium'un "PROXY a:1; DIRECT" biçimindeki yanıtını adrese çevirir. */
function parsePac(s) {
  const m = /^\s*(PROXY|HTTPS|SOCKS5?|SOCKS4)\s+([^;\s]+)/i.exec(s || '');
  if (!m) return '';
  return { PROXY: 'http', HTTPS: 'https', SOCKS: 'socks4', SOCKS4: 'socks4', SOCKS5: 'socks5' }[m[1].toUpperCase()] + '://' + m[2];
}

// Sunucunun istediği kimlik doğrulama türü (kaynak başına). Parola, sunucu istemeden gönderilmez.
const challenges = new Map();
function parseChallenge(list) {
  const all = [].concat(list || []).join(', '), d = /\bdigest\s+(.*)/i.exec(all);
  if (d) {
    const p = {}; for (const m of d[1].matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|([^\s,]+))/g)) { const k = m[1].toLowerCase(); if (!(k in p)) p[k] = m[2] ?? m[3]; }
    if (p.nonce && /^(md5|sha-256)(-sess)?$/i.test(p.algorithm || 'MD5') && (!p.qop || /\bauth\b/.test(p.qop))) return { type: 'digest', ...p, nc: 0 };
  }
  return /\bbasic\b/i.test(all) ? { type: 'basic' } : null;
}
function authorize(ch, cred, method, uri) {
  if (ch.type === 'basic') return 'Basic ' + Buffer.from(`${cred.user}:${cred.pass}`).toString('base64');
  const algo = ch.algorithm || 'MD5', H = (s) => crypto.createHash(/sha/i.test(algo) ? 'sha256' : 'md5').update(s).digest('hex');
  const nc = (++ch.nc).toString(16).padStart(8, '0'), cn = crypto.randomBytes(8).toString('hex');
  let a1 = H(`${cred.user}:${ch.realm || ''}:${cred.pass}`); if (/-sess$/i.test(algo)) a1 = H(`${a1}:${ch.nonce}:${cn}`);
  const a2 = H(`${method}:${uri}`), response = ch.qop ? H(`${a1}:${ch.nonce}:${nc}:${cn}:auth:${a2}`) : H(`${a1}:${ch.nonce}:${a2}`);
  const q = (s) => String(s).replace(/["\\\r\n]/g, '\\$&');
  return `Digest username="${q(cred.user)}", realm="${q(ch.realm || '')}", nonce="${q(ch.nonce)}", uri="${uri}", response="${response}", algorithm=${algo}` + (ch.qop ? `, qop=auth, nc=${nc}, cnonce="${cn}"` : '') + (ch.opaque ? `, opaque="${q(ch.opaque)}"` : '');
}

/**
 * Yönlendirmeleri izleyen GET. Çerez ve kimlik bilgisi yalnızca ait olduğu
 * kaynağa gönderilir; başka siteye yönlendirilince düşürülür.
 */
async function request(url, opts = {}) {
  const { headers = {}, auth, authFor, userAgent, maxRedirects = 10 } = opts;
  const origin = new URL(url).origin;
  const jar = new Map(); // host -> Map(ad -> değer)
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new LuError('scheme', u.protocol, { fatal: true });
    const h = { 'User-Agent': userAgent || DEFAULT_UA, Accept: '*/*', 'Accept-Encoding': 'identity' };
    const same = u.origin === origin;
    for (const [k, v] of Object.entries(headers)) {
      if (!v) continue;
      if (!same && /^(cookie|authorization)$/i.test(k)) continue;
      h[k] = v;
    }
    const set = jar.get(u.host);
    if (set && set.size) h.Cookie = [h.Cookie, ...[...set].map(([k, v]) => `${k}=${v}`)].filter(Boolean).join('; ');
    let cred = same ? auth : null;
    if (u.username) {
      cred = { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) };
      u.username = ''; u.password = '';
    }
    if (!cred && authFor) cred = authFor(u.host);
    const proxy = typeof opts.proxy === 'function' ? await opts.proxy(u.href) : opts.proxy;
    const ask = (ch) => once(u.href, { ...opts, proxy, headers: ch ? { ...h, Authorization: authorize(ch, cred, opts.method || 'GET', u.pathname + u.search) } : h });
    const login = cred && !h.Authorization;
    let res = await ask(login ? challenges.get(u.origin) : null);
    if (res.statusCode === 401 && login) {
      const ch = parseChallenge(res.headers['www-authenticate']);
      if (ch) { challenges.set(u.origin, ch); res.destroy(); res = await ask(ch); }
    }
    if (REDIRECTS.has(res.statusCode) && res.headers.location) {
      for (const c of res.headers['set-cookie'] || []) {
        const m = /^\s*([^=;\s]+)=([^;]*)/.exec(c);
        if (m) { if (!jar.has(u.host)) jar.set(u.host, new Map()); jar.get(u.host).set(m[1], m[2]); }
      }
      res.resume();
      try { current = new URL(res.headers.location, u).href; } catch { throw new LuError('redirect', null, { fatal: true }); }
      continue;
    }
    return { res, url: current };
  }
  throw new LuError('redirect', null, { fatal: true });
}

const EXT_BY_TYPE = {
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/x-matroska': '.mkv', 'video/quicktime': '.mov', 'video/x-flv': '.flv',
  'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/ogg': '.ogg', 'audio/wav': '.wav', 'audio/flac': '.flac',
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/avif': '.avif',
  'application/pdf': '.pdf', 'application/zip': '.zip', 'application/x-zip-compressed': '.zip', 'application/x-7z-compressed': '.7z',
  'application/x-rar-compressed': '.rar', 'application/vnd.rar': '.rar', 'application/gzip': '.gz', 'application/x-tar': '.tar',
  'application/json': '.json', 'text/html': '.html', 'text/plain': '.txt', 'text/csv': '.csv', 'application/xml': '.xml', 'text/xml': '.xml',
  'application/x-msdownload': '.exe', 'application/x-msi': '.msi', 'application/vnd.android.package-archive': '.apk',
  'application/x-apple-diskimage': '.dmg', 'application/epub+zip': '.epub', 'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
};

function fixUtf8(s) {
  // Node başlıkları latin1 okur; çoğu sunucu ham UTF-8 gönderir.
  if (!/[\u0080-\u00ff]/.test(s) || /[^\u0000-\u00ff]/.test(s)) return s;
  const d = Buffer.from(s, 'latin1').toString('utf8');
  return d.includes('\ufffd') ? s : d;
}

function parseDisposition(v) {
  if (!v) return null;
  const star = /filename\*\s*=\s*([\w-]+)'[^']*'([^;]+)/i.exec(v);
  if (star) {
    const raw = star[2].trim().replace(/^"|"$/g, '');
    try {
      if (/utf-?8/i.test(star[1])) return decodeURIComponent(raw);
      return raw.replace(/%([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16)));
    } catch {}
  }
  const q = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(v) || /filename\s*=\s*([^;]+)/i.exec(v);
  if (!q) return null;
  let n = fixUtf8(q[1].replace(/\\(.)/g, '$1').trim());
  if (/%[0-9a-f]{2}/i.test(n)) { try { n = decodeURIComponent(n); } catch {} }
  return n || null;
}

function nameFromUrl(url) {
  const u = new URL(url);
  const last = u.pathname.split('/').filter(Boolean).pop() || '';
  let n = last;
  try { n = decodeURIComponent(last); } catch {}
  return n;
}

function pickName(headers, finalUrl, originalUrl) {
  const type = (headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const disp = parseDisposition(headers['content-disposition']);
  let name = disp;
  if (!name) {
    const a = nameFromUrl(finalUrl);
    const b = originalUrl ? nameFromUrl(originalUrl) : '';
    // Yönlendirme sonrası ad anlamsızsa (uzantısız kimlik) ilk adresi tercih et.
    name = !path.extname(a) && path.extname(b) ? b : a || b || new URL(finalUrl).hostname;
  }
  name = sanitizeName(name);
  const ext = path.extname(name).toLowerCase();
  const want = EXT_BY_TYPE[type];
  if (want && (!ext || !/^\.[a-z0-9]{1,8}$/.test(ext) || (!disp && /^\.(php|aspx?|jsp|cgi)$/.test(ext)))) name += want;
  return name;
}

function parseHead(res, finalUrl, originalUrl) {
  const h = res.headers;
  const cr = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(h['content-range'] || '');
  const partial = res.statusCode === 206 && !!cr;
  const encoded = !!h['content-encoding'] && h['content-encoding'] !== 'identity';
  let size = partial ? (cr[3] === '*' ? -1 : Number(cr[3])) : h['content-length'] !== undefined ? Number(h['content-length']) : -1;
  if (encoded) size = -1;
  return {
    status: res.statusCode,
    partial, encoded, size,
    rangeStart: cr ? Number(cr[1]) : 0,
    resumable: partial && size > 0 && !encoded,
    etag: h.etag || null,
    lastModified: h['last-modified'] || null,
    type: (h['content-type'] || '').split(';')[0].trim().toLowerCase(),
    name: pickName(h, finalUrl, originalUrl),
  };
}

function httpError(res) {
  const s = res.statusCode;
  const ra = Number(res.headers['retry-after']);
  const transient = s === 408 || s === 425 || s === 429 || s >= 500;
  return new LuError('http', `HTTP ${s}`, { status: s, fatal: !transient, retryAfter: ra > 0 ? Math.min(ra, 120) * 1000 : 0 });
}

/** Dosyayı indirmeden adını, boyutunu ve parça desteğini öğrenir. */
async function probe(url, opts = {}) {
  let r = await request(url, { ...opts, headers: { ...opts.headers, Range: 'bytes=0-0' }, timeout: opts.timeout || 15000 });
  if (r.res.statusCode === 416 || (r.res.statusCode >= 400 && r.res.statusCode !== 401 && r.res.statusCode !== 404)) {
    r.res.destroy();
    r = await request(url, { ...opts, timeout: opts.timeout || 15000 });
  }
  const { res } = r;
  try {
    if (res.statusCode >= 400) throw httpError(res);
    return { ...parseHead(res, r.url, url), finalUrl: r.url };
  } finally { res.destroy(); }
}

module.exports = { parsePac, request, probe, parseHead, parseDisposition, httpError, pickName, DEFAULT_UA };
