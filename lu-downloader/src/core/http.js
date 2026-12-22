'use strict';
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { HttpProxyAgent } = require('http-proxy-agent');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { SocksProxyAgent } = require('socks-proxy-agent');
const { LuError, sanitizeName, splitExt } = require('./util');
const { FILE_EXTS } = require('./categories');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Aynı siteye peş peşe açılan bağlantılar adresi baştan sormaz: sorgular disk yazmalarıyla aynı kuyrukta bekler.
 * Bir siteye son bağlanılabilen adres öne alınır: çalışmayan IPv6 adresi her bağlantıda yeniden beklenmesin.
 */
const reachable = new Map(), names = new Map(), NAME_MS = 30000;
function lookup(host, opts, cb) {
  const key = `${host}|${opts.family || 0}|${opts.hints || 0}`, hit = opts.all && names.get(key), good = reachable.get(host);
  const give = (list) => cb(null, good ? [...list].sort((a, b) => (b.address === good) - (a.address === good)) : list);
  if (hit && Date.now() - hit.at < NAME_MS) return process.nextTick(give, hit.list);
  dns.lookup(host, opts, (e, list, family) => {
    if (e || !Array.isArray(list)) return cb(e, list, family);
    if (names.size > 500) names.clear();
    names.set(key, { at: Date.now(), list }); give(list);
  });
}
/** Bağlanılamayan sitenin adresi yeniden sorulur. */
const forget = (host) => { for (const k of names.keys()) if (k.startsWith(host + '|')) names.delete(k); };

const agentCache = new Map();
function agentFor(protocol, proxy) {
  const key = protocol + '|' + (proxy || '');
  let a = agentCache.get(key);
  if (!a) {
    const opts = { keepAlive: true, keepAliveMsecs: 5000, maxSockets: Infinity, maxFreeSockets: 32, scheduling: 'lifo' };
    if (!proxy) a = new (protocol === 'https:' ? https : http).Agent({ ...opts, lookup, autoSelectFamilyAttemptTimeout: 1000 });
    else if (/^socks/i.test(proxy)) a = new SocksProxyAgent(proxy, opts);
    else a = protocol === 'https:' ? new HttpsProxyAgent(proxy, opts) : new HttpProxyAgent(proxy, opts);
    agentCache.set(key, a);
  }
  return a;
}

/** Proxy kaynaklı hatayı sitenin hatasından ayırır. */
function explainProxy(e, proxy) {
  if (!proxy || e instanceof LuError) return e;
  if (/authentication/i.test(e.message)) return new LuError('proxyAuth', e.message, { fatal: true });
  return e.syscall === 'connect' || e.code === 'ENOTFOUND' || /proxy connection/i.test(e.message) ? new LuError('proxyDown', e.message) : e;
}

/**
 * Küçük bir yanıtı bütünüyle okur. max bayt aşılırsa hata verir (cut: o kadarıyla yetinir).
 * Veri idle ms kesilirse ya da iş total ms'yi aşarsa vazgeçer; yanıtı yarıda bırakan sunucu işi sonsuza dek bekletmesin.
 */
async function readBody(res, { max, cut = false, idle = 20000, total = 3e5 }) {
  const parts = [], give = () => res.destroy(new LuError('timeout')); let n = 0;
  const quiet = setTimeout(give, idle), all = setTimeout(give, total);
  try {
    for await (const c of res) { quiet.refresh(); n += c.length; parts.push(c); if (n > max) { if (cut) break; throw new LuError('big', null, { fatal: true }); } }
    return Buffer.concat(parts);
  } finally { clearTimeout(quiet); clearTimeout(all); res.destroy(); }
}

/** timeout: bağlandıktan sonra yanıt başlığı için tanınan süre. */
function once(url, o) {
  const { method = 'GET', headers, proxy, signal, timeout = 30000 } = o;
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    let agent;
    try { agent = agentFor(u.protocol, proxy); }
    catch { return reject(new LuError('proxy', 'proxy', { fatal: true })); }
    // Kurallara tam uymayan sunuculardan da indirilebilsin diye başlık denetimi gevşektir.
    const req = mod.request(u, { method, headers, agent, signal, maxHeaderSize: 262144, insecureHTTPParser: true });
    let timer, answered = false;
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => req.destroy(new LuError('timeout')), ms); };
    arm(20000);
    req.on('socket', (s) => {
      if (!s.connecting) return arm(timeout);
      s.once('connect', () => { arm(timeout); if (!proxy) { if (reachable.size > 500) reachable.clear(); reachable.set(u.hostname, s.remoteAddress); } });
    });
    req.on('response', (res) => { answered = true; clearTimeout(timer); res.on('error', () => {}); resolve(res); });
    req.on('error', (e) => {
      clearTimeout(timer);
      if (answered) return; // yanıt sürerken kopan bağlantıyı yanıtı okuyan görür; burada yeni istek açılmaz
      if (!req.socket || req.socket.connecting || e.syscall === 'connect') forget(u.hostname);
      if (signal && signal.aborted) return reject(new LuError('aborted'));
      // Boşta bekleyen bağlantıyı sunucu tam o sırada kapatmış: yenisiyle hemen tekrarla.
      if (req.reusedSocket && ['ECONNRESET', 'EPIPE'].includes(e.code)) return resolve(once(url, o));
      reject(explainProxy(e, proxy));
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

/** com.tr, co.uk gibi ortak uzantılara çerez yazılamaz. */
const covers = (host, d) => host === d || (host.endsWith('.' + d) && d.includes('.') && !net.isIP(host) && !/^(com|co|net|org|gov|edu|gen|web|info|ac|k12|bel|av|dr|pol|tel|tv|biz|name|ne|or|go)\.[a-z]{2}$/.test(d));

/** Yönlendirme zincirinde verilen çerezler. Alan adı kuralına uyan sonraki adreslere gönderilir, aynı adlı eskisinin yerine geçer. */
class Jar {
  constructor() { this.list = []; }
  take(res, u) {
    for (const line of res.headers['set-cookie'] || []) {
      const [pair, ...attrs] = line.split(';'), eq = pair.indexOf('=');
      if (eq < 1) continue;
      const c = { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), host: u.hostname, sub: false };
      let ok = true;
      for (const a of attrs) {
        const [k, v = ''] = a.split('=').map((x) => x.trim()), key = k.toLowerCase();
        if (key === 'secure') c.secure = true;
        if (key === 'domain' && v) { const d = v.replace(/^\./, '').toLowerCase(); if (covers(u.hostname, d)) { c.host = d; c.sub = true; } else ok = false; }
        if ((key === 'max-age' && Number(v) <= 0) || (key === 'expires' && Date.parse(v) < Date.now())) c.value = null; // silme isteği
      }
      if (!ok) continue;
      this.list = this.list.filter((x) => x.name !== c.name || x.host !== c.host);
      this.list.push(c);
    }
  }
  header(u, given) {
    const all = new Map();
    for (const p of String(given || '').split(/;\s*/)) if (p) all.set(p.split('=')[0].trim(), p);
    for (const c of this.list) if ((c.sub ? covers(u.hostname, c.host) : u.hostname === c.host) && (!c.secure || u.protocol === 'https:')) { if (c.value === null) all.delete(c.name); else all.set(c.name, `${c.name}=${c.value}`); }
    return [...all.values()].join('; ');
  }
}

/** Aynı site mi? Aynı adresin http'den https'e yükselmesi de aynı site sayılır. */
const sameSite = (a, b) => a.hostname === b.hostname && (a.protocol === b.protocol ? a.port === b.port : a.protocol === 'http:' && b.protocol === 'https:' && !a.port && !b.port);

/**
 * Yönlendirmeleri izleyen GET. Çerez ve kimlik bilgisi yalnızca ait olduğu
 * siteye gönderilir; başka siteye yönlendirilince düşürülür.
 */
async function request(url, opts = {}) {
  const { headers = {}, auth, authFor, userAgent, maxRedirects = 20 } = opts;
  const start = new URL(url), jar = new Jar();
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new LuError('scheme', u.protocol, { fatal: true });
    const h = { 'User-Agent': userAgent || DEFAULT_UA, Accept: '*/*', 'Accept-Encoding': 'identity' };
    const same = sameSite(start, u);
    for (const [k, v] of Object.entries(headers)) {
      if (!v) continue;
      if (!same && /^(cookie|authorization)$/i.test(k)) continue;
      h[k] = /[^\x00-\x7f]/.test(v) ? Buffer.from(v).toString('latin1') : v; // tarayıcılar gibi UTF-8 baytlarıyla gönder
    }
    if (same && opts.cookie) h.Cookie = opts.cookie;
    const cookie = jar.header(u, h.Cookie);
    if (cookie) h.Cookie = cookie; else delete h.Cookie;
    let cred = same ? auth : null;
    if (u.username) {
      const plain = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
      cred = { user: plain(u.username), pass: plain(u.password) };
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
      jar.take(res, u);
      res.resume();
      // Sunucu adresi ham bayt olarak yazmış olabilir: baytlar tarayıcıdaki gibi olduğu gibi kodlanır.
      const to = res.headers.location.replace(/[\u0080-\u00ff]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      try { current = new URL(to, u).href; } catch { throw new LuError('redirect', null, { fatal: true }); }
      if (current.length > 65536) throw new LuError('redirect', null, { fatal: true });
      continue;
    }
    return { res, url: current, cookie: h.Cookie }; // cookie: bu adrese doğrudan yapılacak isteklerde aynen (opts.cookie) kullanılabilir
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

const decodeAs = (bytes, label) => { try { return new TextDecoder(label, { fatal: true }).decode(bytes); } catch { return null; } };

/** Node başlıkları latin1 okur; sunucular ham UTF-8 ya da Windows Türkçesi gönderir. */
function fixText(s) {
  if (!/[\u0080-\u00ff]/.test(s) || /[^\u0000-\u00ff]/.test(s)) return s;
  const raw = Buffer.from(s, 'latin1');
  return decodeAs(raw, 'utf-8') ?? decodeAs(raw, 'windows-1254') ?? s;
}
/** E-posta biçiminde yazılmış ad: =?UTF-8?B?...?= */
function fixMime(s) {
  return s.replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (all, label, enc, v) => {
    const raw = /b/i.test(enc) ? Buffer.from(v, 'base64') : Buffer.from(v.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), 'latin1');
    return decodeAs(raw, label) ?? all;
  });
}

function parseDisposition(v) {
  if (!v) return null;
  const star = /filename\*\s*=\s*"?([\w-]+)'[^']*'([^;]+)/i.exec(v);
  if (star) {
    const raw = Buffer.from(star[2].trim().replace(/"$/, '').replace(/%([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), 'latin1');
    const n = decodeAs(raw, star[1]) ?? decodeAs(raw, 'utf-8');
    if (n) return n;
  }
  const q = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(v) || /filename\s*=\s*([^;]+)/i.exec(v);
  if (!q) return null;
  let n = q[1].trim();
  n = /^[a-z]:\\/i.test(n) ? n.split('\\').pop() : n.replace(/\\(.)/g, '$1'); // eski sunucular tam yol yazar: C:\klasör\ad.zip
  n = fixMime(fixText(n));
  if (/%[0-9a-f]{2}/i.test(n)) { try { n = decodeURIComponent(n); } catch {} }
  return n || null;
}

function nameFromUrl(url) {
  const last = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
  try { return decodeURIComponent(last); } catch {}
  return fixText(last.replace(/%([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))));
}
/** indir.php?dosya=rapor.pdf */
function nameFromQuery(url) {
  for (const v of new URL(url).searchParams.values()) { const n = v.split(/[\\/]/).pop(); if (FILE_EXTS.has(extension(n))) return n; }
  return '';
}
const extension = (n) => splitExt(n)[1].split('.').pop().toLowerCase();
const SCRIPT = /^(php\d?|aspx?|ashx|jsp|do|cgi|action)$/;

function pickName(headers, finalUrl, originalUrl) {
  const type = (headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const disp = parseDisposition(headers['content-disposition']);
  let name = disp;
  if (!name) {
    const a = nameFromUrl(finalUrl);
    const b = originalUrl ? nameFromUrl(originalUrl) : '';
    // Yönlendirme sonrası ad anlamsızsa (uzantısız kimlik) ilk adresi tercih et.
    name = !extension(a) && extension(b) ? b : a || b || new URL(finalUrl).hostname;
    if (!FILE_EXTS.has(extension(name))) name = nameFromQuery(finalUrl) || (originalUrl && nameFromQuery(originalUrl)) || name;
  }
  name = sanitizeName(name);
  const ext = extension(name), want = EXT_BY_TYPE[type];
  if (want && !disp && SCRIPT.test(ext)) name = splitExt(name)[0] + want;
  else if (want && (!/^[a-z0-9]{1,8}$/.test(ext) || /^\d+$/.test(ext) && !FILE_EXTS.has(ext))) name += want;
  return name;
}

/** Sıkıştırılmış aktarımı açacak akışlar. Bilinmeyen bir kodlama yazıyorsa dosya olduğu gibi kaydedilir. */
const DECODERS = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress, zstd: zlib.createZstdDecompress };
function encodings(h, name, type) {
  const list = String(h['content-encoding'] || '').toLowerCase().split(',').map((x) => x.trim()).filter((x) => x && x !== 'identity');
  if (!list.length || !list.every((x) => DECODERS[x])) return [];
  // Yaygın sunucu hatası: .tar.gz dosyasının kendisi "gzip ile aktarıldı" diye işaretlenir. Açılırsa dosya bozulur.
  if (list.length === 1 && /gzip/.test(list[0]) && (/gzip|gunzip|tgz/.test(type) || /\.(t?gz|taz|svgz|emz|wmz)$/i.test(name))) return [];
  return list.reverse();
}
const isPage = (type) => /^(text\/html|application\/xhtml\+xml)$/.test(type || '');

function parseHead(res, finalUrl, originalUrl) {
  const h = res.headers;
  const cr = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(h['content-range'] || '');
  const partial = res.statusCode === 206 && !!cr;
  const type = (h['content-type'] || '').split(';')[0].trim().toLowerCase();
  const name = pickName(h, finalUrl, originalUrl), decode = encodings(h, name, type), encoded = decode.length > 0;
  let size = partial ? (cr[3] === '*' ? -1 : Number(cr[3])) : /^\d+$/.test(h['content-length'] || '') ? Number(h['content-length']) : -1;
  if (encoded) size = -1;
  return {
    status: res.statusCode,
    partial, encoded, decode, size, type, name,
    rangeStart: cr ? Number(cr[1]) : 0,
    resumable: partial && size > 0 && !encoded,
    etag: h.etag || null,
    lastModified: h['last-modified'] || null,
    attachment: !!parseDisposition(h['content-disposition']),
  };
}
const decompress = (res, decode) => decode.reduce((s, x) => { const z = DECODERS[x](); s.once('error', (e) => z.destroy(e)); return s.pipe(z); }, res);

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

module.exports = { parsePac, request, readBody, probe, parseHead, parseDisposition, httpError, pickName, decompress, isPage, DEFAULT_UA };
