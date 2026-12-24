'use strict';
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const os = require('os');
const tls = require('tls');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { HttpProxyAgent } = require('http-proxy-agent');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { SocksProxyAgent } = require('socks-proxy-agent');
const { LuError, sanitizeName, steady } = require('./util');
const certs = require('./certs');
const { FILE_HOSTS } = require('./links'); const { FILE_EXTS } = require('./categories'); const { EXT_BY_TYPE, extension, withExt } = require('./filetype');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const PAGE_MS = 2500; // sayfayı yarıda bırakıp susan sunucu en çok bu kadar beklenir

/**
 * Aynı siteye peş peşe açılan bağlantılar adresi baştan sormaz: sorgular disk yazmalarıyla aynı kuyrukta bekler.
 * Bir siteye son bağlanılabilen adres öne alınır: çalışmayan IPv6 adresi her bağlantıda yeniden beklenmesin.
 */
const reachable = new Map(), names = new Map(), NAME_MS = 30000;
/**
 * Node adresleri sırayla dener: yanıt vermeyeni TRY_MS sonra bırakır, yalnızca sonuncuyu bekler. Sonuncu, bu bilgisayarda çalışmayan bir IPv6 adresiyse
 * yavaş bağlanan site "ulaşılamadı" sayılırdı. O yüzden İnternet'e açık IPv6'sı olmayan bilgisayarda IPv6 adresleri denenmez, olup da ulaşamayanda sona kalır.
 */
const TRY_MS = 2500, SIX_MS = 600000, six = { at: -Infinity, own: true, lost: -Infinity };
function ownSix() {
  if (steady() - six.at < 10000) return six.own;
  let own = true; try { own = Object.values(os.networkInterfaces()).flat().some((a) => !a.internal && net.isIPv6(a.address) && /^[23]/.test(a.address) && !/^(2001:0?:|2002:)/.test(a.address)); } catch {} // 2001:0, 2002: eski tüneller
  Object.assign(six, { at: steady(), own }); return own;
}
function arrange(list, good) {
  const four = list.filter((a) => a.family === 4), late = steady() - six.lost < SIX_MS;
  if (four.length && four.length < list.length && !ownSix()) list = four;
  const rank = (a) => (a.address === good ? 2 : late && a.family === 4 ? 1 : 0);
  return [...list].sort((a, b) => rank(b) - rank(a));
}
/** Bağlanılan adres hatırlanır; önce IPv6 denenip IPv4'e kalındıysa sonraki sitelerde IPv4'ten başlanır. */
function reached(host, s) {
  if (reachable.size > 500) reachable.clear();
  reachable.set(host, s.remoteAddress); if (net.isIPv4(s.remoteAddress) && (s.autoSelectFamilyAttemptedAddresses || []).some((a) => a.split(':').length > 2)) six.lost = steady();
}
function lookup(host, opts, cb) {
  const key = `${host}|${opts.family || 0}|${opts.hints || 0}`, hit = opts.all && names.get(key), good = reachable.get(host);
  const give = (list) => cb(null, arrange(list, good));
  if (hit && steady() - hit.at < NAME_MS) return process.nextTick(give, hit.list);
  dns.lookup(host, opts, (e, list, family) => {
    if (e || !Array.isArray(list)) return cb(e, list, family);
    if (names.size > 500) names.clear();
    names.set(key, { at: steady(), list }); give(list);
  });
}
/** Bağlanılamayan sitenin adresi yeniden sorulur. */
const forget = (host) => { for (const k of names.keys()) if (k.startsWith(host + '|')) names.delete(k); };

const STALE_MS = 8000; // önceki istekten kalan bağlantıda yanıt bu kadar beklenir
const agentCache = new Map();
function agentFor(protocol, proxy) {
  const key = protocol + '|' + (proxy || '');
  let a = agentCache.get(key);
  if (!a) {
    const opts = { keepAlive: true, keepAliveMsecs: 5000, maxSockets: Infinity, maxFreeSockets: 32, scheduling: 'lifo' };
    if (!proxy) a = new (protocol === 'https:' ? https : http).Agent({ ...opts, lookup, autoSelectFamilyAttemptTimeout: TRY_MS });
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
  if (['EACCES', 'EPERM'].includes(e.code)) return e; // proxy'nin değil, güvenlik duvarının işi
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

/** Sitenin gönderdiği sertifikaların sonuncusu. Bağlantı yalnızca bunun için açılır, siteye hiçbir şey gönderilmez. */
const lastCert = (u, proxy) => new Promise((resolve) => {
  const req = https.request(u, { agent: agentFor(u.protocol, proxy), rejectUnauthorized: false });
  const end = (c) => { clearTimeout(timer); resolve(c); req.destroy(); }, timer = setTimeout(end, 10000);
  req.on('error', () => end());
  req.on('socket', (s) => s.once('secureConnect', () => {
    let c = s.getPeerX509Certificate();
    for (let i = 0; i < 10 && c && c.issuerCertificate; i++) c = c.issuerCertificate;
    end(c);
  }));
});

/** Sunucunun göndermeyi unuttuğu ara sertifikayı, elindekinde yazan adresten alır; tarayıcılar da öyle yapar. */
async function complete(u, proxy) {
  const got = [];
  try {
    for (let c = await lastCert(u, proxy); c && got.length < 4;) {
      const at = /^CA Issuers - URI:(http:\S+)/m.exec(c.infoAccess || ''); if (!at) break;
      const { res } = await request(at[1], { proxy, timeout: 8000, maxRedirects: 3 });
      c = new crypto.X509Certificate(await readBody(res, { max: 65536, idle: 8000, total: 15000 }));
      if (c.issuer === c.subject) break; // zincirin kökü: ona güvenmek sitenin değil kullanıcının kararıdır
      got.push(c.toString());
    }
  } catch {}
  certs.trust(got);
}
const completed = new Map(); // site -> eksik ara sertifikası arandı
/** Sertifikası tanınmayan site için, tarayıcıların baktığı iki yere daha bakılır. */
async function learn(u, proxy, code) {
  const seen = certs.round(); certs.trustSystem();
  if (certs.round() !== seen || !/^UNABLE/.test(code)) return; // kendi imzaladığı sertifikanın eksiği yoktur
  if (!completed.has(u.host)) {
    completed.set(u.host, complete(u, proxy));
    setTimeout(() => completed.delete(u.host), 60000).unref();
  }
  await completed.get(u.host);
}

/** timeout: bağlandıktan sonra yanıt başlığı için tanınan süre. */
function once(url, o) {
  const { method = 'GET', headers, proxy, signal, timeout = 30000 } = o, known = certs.round();
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    let agent;
    try { agent = agentFor(u.protocol, proxy); }
    catch { return reject(new LuError('proxy', 'proxy', { fatal: true })); }
    // Kurallara tam uymayan sunuculardan da indirilebilsin diye başlık denetimi gevşektir.
    const ip = u.hostname.replace(/^\[|\]$/g, ''), who = proxy && net.isIP(ip) && { checkServerIdentity: (_, c) => tls.checkServerIdentity(ip, c) }; // vekil aracısı IP adresini iletmiyor, sertifika "localhost" ile karşılaştırılıyordu
    const req = mod.request(u, { method, headers, agent, signal, maxHeaderSize: 262144, insecureHTTPParser: true, ...who });
    let timer, answered = false;
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => req.destroy(new LuError('timeout')), ms); };
    arm(20000);
    req.on('socket', (s) => {
      if (!s.connecting) return arm(req.reusedSocket ? Math.min(timeout, STALE_MS) : timeout);
      s.once('connect', () => { arm(timeout); if (!proxy) reached(u.hostname, s); });
    });
    req.on('response', (res) => { answered = true; clearTimeout(timer); res.on('error', () => {}); resolve(res); });
    req.on('error', (e) => {
      clearTimeout(timer);
      if (answered) return; // yanıt sürerken kopan bağlantıyı yanıtı okuyan görür; burada yeni istek açılmaz
      if (!req.socket || req.socket.connecting || e.syscall === 'connect') forget(u.hostname);
      if (signal && signal.aborted) return reject(new LuError('aborted'));
      // Boşta bekleyen bağlantıyı sunucu tam o sırada kapatmış ya da ağ değişince o bağlantı sessizce ölmüş: yenisiyle hemen tekrarla.
      if (req.reusedSocket && ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'timeout'].includes(e.code)) {
        if (/time/i.test(e.code)) for (const l of Object.values(agent.freeSockets)) for (const s of [...l]) s.destroy(); // boşta bekleyen ötekiler de ölmüştür
        return resolve(once(url, o));
      }
      if (certs.UNTRUSTED.test(e.code)) {
        return resolve((certs.round() === known ? learn(u, proxy, e.code) : Promise.resolve()).then(() => { if (certs.round() === known) throw e; return once(url, o); }));
      }
      reject(explainProxy(e, proxy));
    });
    req.end();
  });
}

/** Chromium'un "PROXY a:1; DIRECT" biçimindeki yanıtı: sırayla denenecek adresler. Boş yazı, doğrudan bağlanmak demek. */
function parsePac(s) {
  const kinds = { PROXY: 'http', HTTPS: 'https', SOCKS: 'socks4', SOCKS4: 'socks4', SOCKS5: 'socks5' };
  return String(s || '').split(';').map((x) => { const [k, at] = x.trim().split(/\s+/), t = k.toUpperCase(); return t === 'DIRECT' ? '' : Object.hasOwn(kinds, t) && at ? `${kinds[t]}://${at}` : null; }).filter((x) => x !== null);
}
/** Proxy yerinde mi? */
const answers = (proxy) => new Promise((ok) => {
  const u = new URL(proxy), s = net.connect({ host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || { 'http:': 80, 'https:': 443 }[u.protocol] || 1080 }), end = (v) => { s.destroy(); ok(v); };
  s.setTimeout(3000, () => end(false)); s.once('connect', () => end(true)); s.once('error', () => end(false));
}).catch(() => false);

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

/** Akışın başını (en az min bayt, bitiyorsa hepsini) tüketmeden okur: okunan yerine konur. ms: bu kadar bekler, o ana dek gelenle yetinir. */
function peek(res, min = 1, ms = 0) {
  if (res.readableEnded) return Promise.resolve(Buffer.alloc(0));
  return new Promise((resolve, reject) => {
    const got = []; let n = 0, late = false;
    const timer = ms && setTimeout(() => { late = true; on(); }, ms);
    const end = (f, v) => { clearTimeout(timer); res.off('readable', on); res.off('end', on); res.off('close', on); res.off('error', no); f(v); };
    const on = () => {
      for (let c; n < min && (c = res.read()) !== null; n += c.length) got.push(c);
      if (n < min && !late && !res.complete && !res.readableEnded && !res.destroyed) return;
      const b = Buffer.concat(got); if (n && !res.destroyed) res.unshift(b); end(resolve, b);
    };
    const no = (e) => end(reject, e);
    res.on('readable', on); res.on('end', on); res.on('close', on); res.on('error', no);
  });
}

/**
 * "İndirmen birkaç saniye içinde başlayacak" sayfasının tarayıcıyı gönderdiği dosya. Bazı siteler (VLC, SourceForge) dosyanın adresini isteyen
 * tarayıcıya önce bunu verir: <meta http-equiv="refresh" content="5;URL='https://…/vlc-3.0.21-win64.exe'">. Başka sayfaya gönderiyorsa null.
 */
async function forwarded(res, base) {
  const h = res.headers, whole = /^bytes 0-(\d+)\/(\d+)$/i.exec(h['content-range'] || '');
  if (!isPage((h['content-type'] || '').split(';')[0].trim().toLowerCase()) || parseDisposition(h['content-disposition']) || h['content-length'] === '0') return null;
  if (res.statusCode !== 200 && !(res.statusCode === 206 && whole && Number(whole[1]) + 1 === Number(whole[2]))) return null;
  const html = (await peek(res, 65536, PAGE_MS)).toString().replace(/<!--[\s\S]*?(?:-->|$)/g, ''), rules = [h.refresh || ''], meta = /<meta\b/gi;
  for (let m, end; (m = meta.exec(html)) && (end = html.indexOf('>', m.index)) > 0; meta.lastIndex = end) {
    const tag = html.slice(m.index, Math.min(end, m.index + 4096)), v = /\brefresh\b/i.test(tag) && /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(tag);
    if (v) rules.push((v[1] ?? v[2] ?? v[3]).replace(/&(?:amp|#0*38|#x0*26);/gi, '&').replace(/&(?:quot|apos|#0*39|#0*34);/gi, "'"));
  }
  for (const r of rules) {
    const [, q, rest = ''] = /^[\s\d.]*[;,\s]\s*(?:url\s*=\s*)?(["']?)(.*)$/is.exec(r) || [];
    try {
      const to = new URL((q ? rest.split(q)[0] : rest).trim(), base); to.hash = '';
      if (rest && /^https?:$/.test(to.protocol) && to.href.length <= 65536 && (FILE_EXTS.has(extension(nameFromUrl(to))) || nameFromQuery(to))) return to.href;
    } catch {}
  }
  return null;
}

/**
 * Yönlendirmeleri izleyen GET. through: dosya beklenirken gelen "indirmen başlıyor" sayfasının gösterdiği dosyaya da geçilir. Çerez ve kimlik bilgisi yalnızca ait olduğu
 * siteye gönderilir; başka siteye yönlendirilince düşürülür.
 */
async function request(url, opts = {}) {
  const { headers = {}, auth, authFor, userAgent, maxRedirects = 20 } = opts;
  const start = new URL(url), jar = new Jar();
  let current = url, pages = 0;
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
    let proxy = typeof opts.proxy === 'function' ? await opts.proxy(u.href) : opts.proxy;
    const ask = async (ch) => {
      const go = () => once(u.href, { ...opts, proxy, headers: ch ? { ...h, Authorization: authorize(ch, cred, opts.method || 'GET', u.pathname + u.search) } : h });
      try { return await go(); } catch (e) {
        if (e.code !== 'proxyDown' || !opts.proxy.lost) throw e;
        opts.proxy.lost(proxy); const next = await opts.proxy(u.href); if (next === proxy) throw e; // ortadan kalkan proxy'nin yedeği varsa beklemeden ona geçilir
        proxy = next; return go();
      }
    };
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
    const file = opts.through && pages < 2 && await forwarded(res, current);
    if (file && file !== current) { pages++; jar.take(res, u); res.destroy(); current = file; continue; }
    return { res, url: current, cookie: h.Cookie }; // cookie: bu adrese doğrudan yapılacak isteklerde aynen (opts.cookie) kullanılabilir
  }
  throw new LuError('redirect', null, { fatal: true });
}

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
  for (const v of new URL(url).searchParams.values()) { const n = v.split(/[\\/]/).pop(), e = extension(n); if (FILE_EXTS.has(e) && e !== 'ai') return n; } // ".ai" adreste çoğu kez site adıdır
  return '';
}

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
  return withExt(sanitizeName(name), EXT_BY_TYPE[type], !!disp);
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
/** Dosya yerine gelen sayfa ne diyor? Google Drive kota dolunca dosyayı birkaç saat, en çok bir gün vermez. */
const pageCode = (url, html) => (FILE_HOSTS.test(new URL(url).hostname) && /<title>[^<]{0,80}quota/i.test(html) ? 'drivequota' : 'webpage');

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
    rangeStart: cr ? Number(cr[1]) : 0, rangeEnd: cr ? Number(cr[2]) : Infinity,
    resumable: partial && size > 0 && !encoded,
    ranges: !partial && size > 0 && !encoded && /^bytes$/i.test((h['accept-ranges'] || '').trim()), // bütününü gönderdi ama parça da verebildiğini söylüyor
    etag: h.etag || null,
    lastModified: h['last-modified'] || null,
    attachment: !!parseDisposition(h['content-disposition']),
  };
}
const decompress = (res, decode) => decode.reduce((s, x) => { const z = DECODERS[x](); s.once('error', (e) => z.destroy(e)); return s.pipe(z); }, res);

/** Yanıt dosya getirmiyor mu? Gövdesiz 202 ve 204 de öyle: site dosyayı daha hazırlıyor ya da önce tarayıcıda doğrulama istiyor. Boş dosya inmiş sayılmasın. */
const refusal = (res) => res.statusCode >= 400 || res.statusCode === 204 || (res.statusCode === 202 && res.headers['content-length'] === '0');
function httpError(res) {
  const s = res.statusCode; if (s === 407) return new LuError('proxyAuth', 'HTTP 407', { fatal: true });
  const ra = Number(res.headers['retry-after']);
  const transient = s === 408 || s === 425 || s === 429 || s >= 500 || (s === 202 && ra > 0);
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
    if (refusal(res)) throw httpError(res);
    const head = parseHead(res, r.url, url), page = isPage(head.type) && !head.attachment; // ek olarak yollanan .html dosyadır
    if (page && FILE_HOSTS.test(new URL(r.url).hostname)) throw new LuError(pageCode(r.url, String(await peek(res, 1024, PAGE_MS))), null, { fatal: true });
    return { ...head, page, finalUrl: r.url };
  } finally { res.destroy(); }
}

module.exports = { parsePac, answers, request, readBody, peek, probe, parseHead, parseDisposition, refusal, httpError, pickName, decompress, isPage, pageCode, PAGE_MS, DEFAULT_UA };
