'use strict';
const http = require('http');
const crypto = require('crypto');
const os = require('os');
const net = require('net');
const path = require('path');
const cp = require('child_process');

const isPrivate = (ip) => { const a = String(ip || '').replace(/^::ffff:/, ''); return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) && net.isIPv4(a); };

/** Telefonun ulaşabileceği yerel adresler; sanal ağ kartları sona atılır. */
function lanAddresses(all = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(all)) for (const i of list || []) if ((i.family === 'IPv4' || i.family === 4) && !i.internal && isPrivate(i.address) && !i.address.startsWith('169.254.')) out.push({ ip: i.address, virtual: /vethernet|virtual|vmware|vbox|docker|wsl|br-|tailscale|zerotier|hamachi/i.test(name) });
  return out.sort((a, b) => a.virtual - b.virtual || b.ip.startsWith('192.168.') - a.ip.startsWith('192.168.')).map((x) => x.ip);
}

/** Windows'a sorulan: açık ağların türü ile bu programın güvenlik duvarı kuralları, satır satır. Yönetici olmayan hesap da okuyabilir. */
const WALL = [
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8', '$f=New-Object -ComObject HNetCfg.FwPolicy2', '$t=@{Domain=1;Private=2;Public=4}',
  'Get-NetConnectionProfile|%{$k="$($_.NetworkCategory)" -replace "Auth.*";"ag|$k|$($f.FirewallEnabled($t[$k]))|$($_.InterfaceAlias)"}',
  "$r=Get-Item 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\FirewallRules'", '$r.GetValueNames()|%{$r.GetValue($_)}|?{$_ -like "*\\$env:LU_EXE|*"}',
].join(';');
/**
 * Güvenlik duvarı telefonu hangi ağ kartlarında engelliyor? Windows soruyu sorduğu an engel kuralı koyar, izin verilince değiştirir;
 * "İptal" denirse kural kalır ve bir daha sorulmaz. Programın hiç kuralı yoksa bir şey söylenemez. rule: engelleyen kuralın adı ve programı.
 */
function walled(text, exe) {
  const fold = (s) => String(s).replace(/[İIı]/g, 'i').toLowerCase().replace(/\u0307/g, ''), nets = [], rules = [];
  for (const line of String(text).split(/\r?\n/)) {
    const p = line.split('|'); if (p[0] === 'ag') { if (p[2] === 'True') nets.push({ kind: p[1], card: p.slice(3).join('|') }); continue; }
    const r = { Profile: [] }; for (const x of p.slice(1)) { const i = x.indexOf('='), k = x.slice(0, i), v = x.slice(i + 1); if (k === 'Profile') r.Profile.push(v); else if (['Action', 'Active', 'Dir', 'Protocol', 'App', 'Name'].includes(k)) r[k] = v; }
    if (r.Dir === 'In' && r.Active === 'TRUE' && (r.Protocol || '6') === '6' && r.App && fold(r.App) === fold(exe)) rules.push(r);
  }
  const has = (act, kind) => rules.find((r) => r.Action === act && (!r.Profile.length || r.Profile.includes(kind)));
  const shut = rules.length ? nets.filter((n) => has('Block', n.kind) || !has('Allow', n.kind)) : [], r = shut.length && (has('Block', shut[0].kind) || rules[0]);
  return { cards: shut.map((n) => n.card), rule: r ? { name: r.Name, app: r.App } : null };
}

const TEXT = {
  tr: { t: 'Bilgisayara gönder', p: 'Bağlantıları yapıştır', q: 'Video kalitesi', best: 'En iyi', mp3: 'Yalnızca ses (MP3)', b: 'İndir', ok: 'gönderildi', dup: 'zaten listede', bad: 'geçersiz', none: 'Bağlantı bulunamadı.', big: 'Metin çok uzun. Bölüp parça parça gönder.', rest: 'sığmadı, onları ayrıca gönder', off: 'Bilgisayara ulaşılamadı. Lu Downloader açık mı, aynı Wi-Fi’de misin?', key: 'Anahtar geçersiz. Karekodu yeniden okut.', now: 'Şu an inenler' },
  en: { t: 'Send to computer', p: 'Paste links', q: 'Video quality', best: 'Best', mp3: 'Audio only (MP3)', b: 'Download', ok: 'sent', dup: 'already in list', bad: 'invalid', none: 'No links found.', big: 'The text is too long. Send it in parts.', rest: 'did not fit, send them separately', off: 'Could not reach the computer. Is Lu Downloader open and are you on the same Wi-Fi?', key: 'Invalid key. Scan the QR code again.', now: 'Downloading now' },
};
const LIMIT = 1e6; // istek gövdesi, harf
function page(lang, nonce) {
  const L = TEXT[lang] || TEXT.tr;
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0d0b0b"><meta name="mobile-web-app-capable" content="yes"><title>Lu Downloader</title>
<style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;background:#0d0b0b;color:#f6f1f0;font:16px/1.45 system-ui,sans-serif}main{max-width:480px;margin:auto;padding:max(22px,env(safe-area-inset-top)) 18px 30px}header{display:flex;gap:10px;align-items:center;font-weight:600}h1{font-size:25px;letter-spacing:-.02em;margin:26px 0 16px}h2{font-size:16px;margin:32px 0 4px}label{display:block;color:#c0b6b5;margin:16px 0 6px}textarea,select,button{font:inherit;color:inherit;width:100%;border-radius:12px;border:1px solid #352d2d;background:#181515;padding:13px}textarea{min-height:132px;resize:vertical}select{height:50px}:focus-visible{outline:2px solid #e8212e}button{border:0;background:#e8212e;color:#fff;font-weight:600;height:52px;margin-top:20px}button:disabled{opacity:.6}#m{min-height:24px;margin:14px 0 0}#m.e{color:#f0b34a}li{list-style:none;padding:11px 0}ul{margin:0;padding:0}b{display:block;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}progress{width:100%;height:4px;appearance:none;border:0;display:block;margin-top:8px}progress::-webkit-progress-bar{background:#302828;border-radius:2px}progress::-webkit-progress-value{background:#e8212e;border-radius:2px}progress::-moz-progress-bar{background:#e8212e}</style>
<main><header><svg width="26" height="26" viewBox="0 0 64 64" fill="none" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 27v14a11 11 0 0 0 11 11h18a11 11 0 0 0 11-11V27" stroke="#f6f1f0"/><path d="M32 9v26M22.5 26.5 32 36l9.5-9.5" stroke="#e8212e"/></svg>Lu Downloader</header>
<h1>${L.t}</h1><form><label for="x">${L.p}</label><textarea id="x" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://"></textarea><label for="q">${L.q}</label><select id="q"><option value="best">${L.best}</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option><option value="mp3">${L.mp3}</option></select><button>${L.b}</button><p id="m" role="status"></p></form><section hidden><h2>${L.now}</h2><ul></ul></section></main>
<script nonce="${nonce}">const L=${JSON.stringify(L)},$=(s)=>document.querySelector(s),m=$('#m');
const say=(t,e)=>{m.textContent=t;m.className=e?'e':''};
async function call(p,b){const c=new AbortController(),t=setTimeout(()=>c.abort(),10000);try{const r=await fetch(p,{method:'POST',headers:{'X-Lu-Token':location.hash.slice(1),'Content-Type':'application/json'},body:JSON.stringify(b||{}),signal:c.signal});if(r.status===401)throw Error('key');if(!r.ok)throw Error('off');return await r.json()}finally{clearTimeout(t)}}
$('form').onsubmit=async(e)=>{e.preventDefault();if(JSON.stringify($('#x').value).length>${LIMIT-100})return say(L.big,1);const b=$('button');b.disabled=true;say('');try{const r=await call('/gonder',{text:$('#x').value,quality:$('#q').value});if(!r.added&&!r.duplicates&&!r.failed)say(L.none,1);else{say([r.added&&r.added+' '+L.ok,r.duplicates&&r.duplicates+' '+L.dup,r.failed&&r.failed+' '+L.bad,r.rest&&r.rest+' '+L.rest].filter(Boolean).join(', '),!r.added||r.rest);if(r.added&&!r.rest)$('#x').value='';poll()}}catch(x){say(x.message==='key'?L.key:L.off,1)}b.disabled=false};
let busy=0;async function poll(){if(busy||document.hidden)return;busy=1;try{const r=await call('/durum');$('section').hidden=!r.items.length;$('ul').replaceChildren(...r.items.map((i)=>{const l=document.createElement('li'),b=document.createElement('b'),p=document.createElement('progress');b.textContent=i.name;if(i.done!==null)p.value=i.done;l.append(b,p);return l}))}catch(x){$('section').hidden=true;if(x.message==='key')say(L.key,1)}busy=0}
poll();setInterval(poll,2500);onhashchange=()=>{say('');poll()}</script></html>`;
}

// Sayfanın betiğinde: karekod aynı sekmede yeniden okutulunca sayfa baştan yüklenmez, anahtar bu yüzden her istekte adresten okunur; uykudaki ya da başka ağdaki bilgisayar hiç yanıt vermez, 10 sn sonra bırakılır.
const shell = (script, env, timeout = 90000) => new Promise((ok) => { cp.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout, maxBuffer: 8e6, env: { ...process.env, ...env } }, (_e, s) => ok(String(s || ''))); });
/**
 * Telefondan bağlantı almak için yerel ağ sunucusu. Varsayılan olarak kapalıdır.
 * Yalnızca bağlantı eklenebilir ve etkin indirmelerin adı görülebilir; dosyalara erişim yoktur.
 */
class Phone {
  constructor({ token, lang, onLinks, status }) { Object.assign(this, { token, lang, onLinks, status }); this.server = null; this.error = null; }
  listen(port, host = '0.0.0.0') {
    this.close();
    return new Promise((resolve) => {
      const s = (this.server = http.createServer((q, r) => { this.handle(q, r).catch(() => r.destroy()); }));
      s.maxConnections = 60; s.requestTimeout = 15000; s.headersTimeout = 10000; // ağdaki biri bağlantı açıp bekleterek yormasın
      s.on('error', (e) => { this.error = e.code; this.server = null; resolve(false); });
      s.listen(port, host, () => { this.error = null; this.port = s.address().port; resolve(true); });
    });
  }
  close() { if (this.server) { this.server.close(); this.server.closeAllConnections(); this.server = null; } this.error = null; }
  url(ip) { return `http://${ip}:${this.port}/#${this.token}`; }

  /** Güvenlik duvarının telefona kapattığı adresler. */
  async blocked(exe = process.execPath) {
    if (process.platform !== 'win32' || !this.server) return [];
    const out = await (this.asked ||= shell(WALL, { LU_EXE: path.basename(exe) }).finally(() => { this.asked = null; })), w = walled(out, exe), all = os.networkInterfaces(); this.rule = w.rule;
    return lanAddresses().filter((ip) => w.cards.some((c) => (all[c] || []).some((i) => i.address === ip)));
  }
  /** Windows'un sorusuna "İzin ver" denmiş gibi kuralı çevirir. Yönetici onayını Windows ister; vazgeçilirse bir şey değişmez. */
  async allow() {
    const r = this.rule; if (!r || /"/.test(r.name + r.app)) return;
    await shell('Start-Process netsh.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList $env:LU_ARG', { LU_ARG: `advfirewall firewall set rule name="${r.name}" dir=in program="${r.app}" new action=allow profile=any` }, 180000); this.asked = null; // süren bakış eski kuralı görmüş olabilir
  }

  async handle(req, res) {
    const send = (code, body, type = 'application/json', extra = {}) => { res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Connection: 'close', ...extra }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
    // Adres çubuğunda IP dışında bir ad varsa DNS yönlendirme saldırısı olabilir.
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (!isPrivate(req.socket.remoteAddress) || !isPrivate(host)) return send(403, { error: 'host' });
    if (req.method === 'GET' && req.url === '/') { const n = crypto.randomBytes(12).toString('base64'); return send(200, page(this.lang(), n), 'text/html', { 'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${n}'; script-src 'nonce-${n}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'` }); }
    if (req.method !== 'POST') return send(404, { error: 'path' });
    const h = (s) => crypto.createHash('sha256').update(String(s || '')).digest();
    if (!crypto.timingSafeEqual(h(req.headers['x-lu-token']), h(this.token))) return send(401, { error: 'token' });
    let body = ''; req.setEncoding('utf8');
    for await (const c of req) { body += c; if (body.length > LIMIT) return send(413, { error: 'size' }); }
    if (req.url === '/durum') return send(200, { items: this.status() });
    if (req.url !== '/gonder') return send(404, { error: 'path' });
    let b; try { b = Object(JSON.parse(body)); } catch { return send(400, { error: 'json' }); }
    send(200, this.onLinks(String(b.text || ''), String(b.quality || 'best')));
  }
}
module.exports = { Phone, lanAddresses, isPrivate, walled };
