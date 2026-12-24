'use strict';
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MEDIA_HOSTS } = require('./links');
const subs = require('./subs');
const { LuError, sanitizeName, trimEnd, moveFile, steady } = require('./util');

async function baseArgs(ctx, item, url) {
  // Kodlama verilmezse yt-dlp Windows'ta yerel kod sayfasıyla yazar: Türkçe harfli klasör ve başlık bozulur.
  const a = ['--ignore-config', '--no-warnings', '--no-update', '--encoding', 'utf-8', '--ffmpeg-location', ctx.tools.ffdir, '--socket-timeout', '30',
    // YouTube imza çözümü bir JS çalıştırıcısı ister; uygulamanın kendi Node'u kullanılır.
    '--js-runtimes', `node:${process.execPath}`,
    // Boş değer yt-dlp'ye "doğrudan bağlan" demektir; ortam değişkenine düşmesin.
    '--proxy', (await ctx.proxy(url)) || ''];
  const plug = ctx.tools.plugins(); if (plug) a.push('--plugin-dirs', 'default', '--plugin-dirs', plug);
  const h = item.headers || {};
  if (h['User-Agent']) a.push('--user-agent', h['User-Agent']);
  if (h.Referer) {
    a.push('--referer', h.Referer);
    // Oynatıcı yayını sayfadan istediği için tarayıcı Origin de gönderir; bazı yayın sunucuları bunu denetler.
    if (/\.(m3u8|mpd)$/i.test(new URL(url).pathname)) { try { a.push('--add-headers', 'Origin:' + new URL(h.Referer).origin); } catch {} }
  }
  return a;
}
let runs = 0;
/** yt-dlp'yi kendi geçici klasörüyle başlatır: tek dosyalık program oraya 85 MB açar ve zorla kapatılırsa silmez. */
function launch(ctx, args, more, rate) {
  const tmp = path.join(os.tmpdir(), `lu-yt-${process.pid}-${++runs}`), env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', LU_PID: process.pid, ...more };
  // Hız sınırını eklenti (parca.py) bu dosyadan okur: indirme sürerken de değişebilsin.
  const pace = (r) => { try { fs.writeFileSync(path.join(tmp, 'hiz'), Math.floor(r) + '\n'); } catch {} };
  let cwd; try { fs.mkdirSync(tmp); Object.assign(env, { TMP: tmp, TEMP: tmp, TMPDIR: tmp, LU_HIZ: path.join(tmp, 'hiz') }); cwd = tmp; } catch {}
  if (rate) pace(rate);
  const clean = () => fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {});
  try { return Object.assign(spawn(ctx.tools.ytdlp, args, { env, cwd, windowsHide: true, detached: process.platform !== 'win32' }).on('close', clean).on('error', clean), { pace }); }
  catch (e) { clean(); throw barred(e); } // antivirüsün engellediği program için Windows'ta olay gelmez, spawn'ın kendisi fırlatır
}
/** Araç yerinde ama başlatılamıyor. */
const barred = (e) => new LuError('toolrun', e.message, { fatal: true });
const roomy = () => { try { const s = fs.statfsSync(os.tmpdir()); return s.bavail * s.bsize > 2e8; } catch { return true; } };

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else {
    const send = (s) => { try { process.kill(-child.pid, s); } catch { child.kill(s); } }, hard = setTimeout(send, 3000, 'SIGKILL'); // yanıt vermeyen sunucuyu bekleyen FFmpeg ilk işarette kapanmıyor
    child.once('close', () => clearTimeout(hard)); send('SIGTERM');
  }
}

/** yt-dlp'nin hata çıktısını uygulamanın hata koduna çevirir. Asıl neden, ardından gelen genel hataların altında kalmasın. */
function explain(stderr) {
  const lines = stderr.trim().split('\n'), errors = lines.filter((l) => /ERROR/.test(l)).map(explainLine);
  return errors.find((e) => e.code !== 'media') || errors.pop() || explainLine(lines.pop() || '');
}
function explainLine(line) {
  line = line.slice(0, 4000).replace(/^ERROR:\s*/, '');
  const tail = line.search(/please report this issue/i), msg = (tail < 0 ? line : trimEnd(line.slice(0, tail), '; ')).slice(0, 300);
  const fatal = (code, more) => new LuError(code, msg, { fatal: true, ...more });
  const status = Number((/HTTP Error (\d{3})/i.exec(msg) || [])[1]) || 0;
  // İndirme sürerken gelen hata: 404 eksik parçadır; 403 çoğu kez süresi dolan adrestir ve yeniden başlayınca yenilenir.
  if (/got error: .*giving up after/i.test(msg)) return [404, 410].includes(status) ? fatal('fragment') : new LuError('network', msg);
  if (msg === 'LUDIFFERS') return fatal('differs');
  if (/^\[PYI-\d+:ERROR\]/.test(msg)) return fatal(roomy() ? 'toolrun' : 'tempfull'); // yt-dlp kendini geçici klasöre açamamış
  if (/\bff(mpeg|probe) (is |could )?not (be )?(found|installed)|\[WinError (225|1260|4551)\]/i.test(msg)) return fatal('toolrun'); // FFmpeg'i başlatamamış: virüs, ilke, uygulama denetimi
  if (/\bdrm\b/i.test(msg)) return fatal('drm');
  if (/no space left|not enough space/i.test(msg)) return fatal('space');
  if (/cookie(s)? database|dpapi|decrypt.*cookie|cookie.*decrypt/i.test(msg)) return fatal('cookies');
  if (/fragment.*(not found|unable to continue|unavailable)/i.test(msg)) return fatal('fragment');
  if (/unable to obtain file audio codec/i.test(msg)) return fatal('silent');
  if (/unsupported url|no video formats|no video could|no media found/i.test(msg)) return fatal('novideo');
  if (/sign in|log ?in\b|logged in|--cookies|private video|members-only|not a bot|registered users/i.test(msg)) return fatal('login');
  if (status === 407 || /proxy authentication|\b407 proxy/i.test(msg)) return fatal('proxyAuth');
  if (/(winerror|error number -?) ?10013\b/i.test(msg)) return new LuError('blocked', msg); // güvenlik duvarı
  if (/unable to connect to proxy|socks\w*connection.*(errno 111|winerror 10061)/i.test(msg)) return new LuError('proxyDown', msg);
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return fatal('http', { status });
  if (status || /timed? ?out|connection|getaddrinfo|name or service|name resolution|resolve host|unreachable|incompleteread|unable to connect|disconnected|\bEOF\b/i.test(msg)) return new LuError('network', msg);
  if (/\[(Errno \d{1,2}|WinError \d{1,4})\]/.test(msg)) return fatal('disk'); // dosyaya yazılamamış; ağ hatalarının sayıları daha büyük
  return fatal('media');
}

const COOKIE_FILE = 'oturum-';
/** Çerezleri yt-dlp'nin okuduğu Netscape biçiminde yazar. */
function cookieText(jar) {
  const clean = (v) => String(v ?? '').replace(/[\t\r\n]/g, ' ');
  return '# Netscape HTTP Cookie File\n' + jar.filter((c) => c && c.name && c.domain).map((c) => {
    const d = clean(c.domain).replace(/^\./, ''), sub = !c.hostOnly;
    return [(sub ? '.' : '') + d, sub ? 'TRUE' : 'FALSE', clean(c.path) || '/', c.secure ? 'TRUE' : 'FALSE', Math.floor(Number(c.expirationDate) || Date.now() / 1000 + 86400), clean(c.name), clean(c.value)].join('\t') + '\n';
  }).join('');
}
let shut = ''; // çerezleri okunamayan tarayıcı: Windows'ta açık duranlar ve çerezini başka programa okutmayanlar (Chrome, Edge)
const LESSER = /(^|\.)(bilibili\.com|soundcloud\.com)$/i; // giriş yapmayana hata vermeden düşük kalitesini ya da yalnızca başını veren siteler
/**
 * run'ı gerekirse oturum çerezleriyle çalıştırır. Büyük sitelerde çerez ancak site giriş isteyince
 * kullanılır; diğerlerinde yayın çoğu kez oturuma bağlı olduğu için baştan verilir.
 * Tarayıcının çerezleri okunamıyorsa video onlarsız denenir; bunu kullanıcı ancak site giriş isterse öğrenir.
 */
async function withSession(ctx, item, url, run) {
  const jar = item.jar || [], browser = jar.length ? '' : ctx.settings().cookiesBrowser, host = new URL(url).hostname, lesser = LESSER.test(host);
  const denied = (e) => e.code === 'login' || (e.code === 'http' && [401, 403].includes(e.status));
  if (!jar.length && !browser) return run([]);
  const late = (MEDIA_HOSTS.test(host) && !lesser) || (browser && shut === browser);
  if (late) { try { return await run([]); } catch (e) { if (!denied(e)) throw e; } }
  try {
    if (browser) { const r = await run(['--cookies-from-browser', browser]); shut = ''; return r; }
    const file = path.join(ctx.tools.dir, COOKIE_FILE + crypto.randomUUID() + '.txt');
    try { await fs.promises.writeFile(file, cookieText(jar), { mode: 0o600 }); return await run(['--cookies', file]); }
    finally { await fs.promises.rm(file, { force: true, maxRetries: 3 }).catch(() => {}); }
  } catch (e) {
    const unread = e.code === 'cookies'; if (unread) shut = browser;
    if (late || !(unread || (lesser && ['media', 'novideo', 'login', 'http'].includes(e.code)))) throw e;
    try { return await run([]); } catch (x) { throw x.code !== 'aborted' && (denied(x) || !unread) ? e : x; }
  }
}

/** Siteler değiştikçe eski yt-dlp videoyu bulamaz: bundan kaynaklanabilecek hatada yenisi varsa kurulur, bir kez daha denenir. Başlatılamayan araç da bozulmuşsa yenilenir. Sorun yokken de arada yenisine bakılır. */
async function lively(ctx, run) {
  let r; try { r = await run(); } catch (e) {
    if (e.code === 'proxyDown' && ctx.proxy.lost) ctx.proxy.lost(); // sonraki denemede proxy'ye yeniden bakılır, yanıt vermiyorsa yedeğine geçilir
    const fix = e.code === 'toolrun' ? ctx.tools.heal() : ['media', 'novideo', 'login', 'http'].includes(e.code) && ctx.tools.freshen(6);
    if (!fix || !(await fix.catch(() => false))) throw e;
    return run();
  }
  ctx.tools.freshen(72).catch(() => {}); return r;
}
/** Sayfadaki videoyu ya da oynatma listesini inceler; seçilebilir kaliteleri döndürür. */
const inspect = (ctx, o) => lively(ctx, () => look(ctx, o));
async function look(ctx, { url, headers, jar }) {
  await ctx.tools.ensure();
  const at = new URL(url), one = /(^|\.)youtube\.com$/.test(at.hostname) && at.searchParams.get('v') && at.searchParams.get('list');
  const base = await baseArgs(ctx, { headers }, url);
  const out = await withSession(ctx, { jar }, url, (session) => new Promise((resolve, reject) => {
    const c = launch(ctx, [...base, ...session, '-J', '--write-subs', one ? '--no-playlist' : '--yes-playlist', '--flat-playlist', '--playlist-end', '500', '--', url]);
    let o = '', e = '';
    const t = setTimeout(() => { killTree(c); reject(new LuError('timeout')); }, 90000);
    c.stdout.setEncoding('utf8').on('data', (d) => { o += d; });
    c.stderr.setEncoding('utf8').on('data', (d) => { e = (e + d).slice(-64000); });
    c.on('error', (x) => { clearTimeout(t); reject(barred(x)); });
    c.on('close', (code) => { clearTimeout(t); code === 0 ? resolve(o) : reject(explain(e)); });
  }));
  let j; try { j = JSON.parse(out); } catch { throw new LuError('novideo'); }
  if (!j) throw new LuError('novideo');
  if (j._type === 'playlist') {
    const entries = (j.entries || []).filter(Boolean).map((v) => ({ url: v.url || v.webpage_url, title: v.title || v.id || v.url, duration: v.duration || 0 })).filter((v) => /^https?:/.test(v.url || ''));
    if (!entries.length) throw new LuError('novideo');
    return { playlist: true, title: j.title || '', entries };
  }
  const f = j.formats || [];
  const len = (x) => x.filesize || x.filesize_approx || (x.tbr && j.duration ? Math.round((x.tbr * 1000 * j.duration) / 8) : 0);
  const audio = Math.max(0, ...f.filter((x) => x.vcodec === 'none' && x.acodec !== 'none').map(len));
  const heights = new Map();
  for (const x of f) {
    // Dik videonun kalitesi enidir: 720×1280'e her yerde 720p denir, yt-dlp de seçerken kısa kenara bakar.
    const w = Number(x.width), h = Number(x.height), height = Math.round(w > 0 && w < h ? w : h); if (!(height > 0) || x.vcodec === 'none') continue;
    const size = len(x) ? len(x) + (x.acodec === 'none' ? audio : 0) : 0;
    if (size >= (heights.get(height) || 0)) heights.set(height, size);
  }
  return {
    playlist: false, live: !!j.is_live, title: j.title || '', duration: j.duration || 0, uploader: j.uploader || '',
    thumbnail: /^https:/.test(j.thumbnail || '') ? j.thumbnail : '',
    heights: [...heights].sort((a, b) => b[0] - a[0]).map(([height, size]) => ({ height, size })),
    audioSize: audio, silent: f.length > 0 && f.every((x) => x.acodec === 'none' && !/m3u8/.test(x.protocol || '')), // HLS listeleri sesi yazmayı unutabiliyor
    ...(one && !/^(RD|UL|LL$|WL$)/.test(one) ? { list: 'https://www.youtube.com/playlist?list=' + encodeURIComponent(one) } : {}), // RD…: bitmeyen karışık liste
    subtitles: Object.keys(j.subtitles || {}).filter((k) => k !== 'live_chat').slice(0, 60),
  };
}

const AUDIO = ['mp3', 'm4a'];
/** Dosya adında kullanılamayan işaretleri okunur karşılıklarına çevirir. */
const tidy = (t) => t.slice(0, 1000).replace(/\s+/g, ' ').replace(/\s*[:|]\s+|\s+[|/\\]\s*/g, ' - ').replace(/["“”]/g, "'").replace(/[?*<>]/g, '').replace(/[:|/\\]/g, '-');
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
function formatArgs(q = 'best', url = '') {
  if (q === 'mp3') return ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'];
  if (q === 'm4a') return ['-f', 'ba[ext=m4a]/ba/b', '-x', '--audio-format', 'm4a'];
  // res:720 = 720p'yi aşmayan en iyisi; hepsi daha büyükse en küçüğü.
  return ['-f', 'bv*+ba/b', '-S', `res${/^\d{2,5}$/.test(q) ? ':' + q : ''},vcodec:h264,acodec:m4a`,
    // YouTube'un 4K'sı VP9'dur, onu MKV taşısın. Diğer yayınlarda ses türü bilinmese de MP4 her yerde açılır.
    '--merge-output-format', /(^|\.)(youtube(-nocookie)?\.com|youtu\.be)$/.test(hostOf(url)) ? 'mp4/mkv' : 'mp4'];
}

const FRAG = /-Frag(\d+)(\.part)?$/, stem = (p) => path.basename(p, path.extname(p));
/** "1:30" ya da "90" -> milisaniye */
const span = (t, or) => { const p = String(t || '').trim().split(':').map(Number); return t && p.every(Number.isFinite) ? p.reduce((a, b) => a * 60 + b, 0) * 1000 : or; };
const LOST = /Failed to reload playlist|failed too many times|Input\/output error|Error during demuxing|Connection (reset|refused|timed out)|timed out|unreachable/i; // FFmpeg yayını kopunca böyle bitirir
const KEPT = '.eski'; // bağlantısı değişen videoda dosyanın ayrılan son bölümü; yenisi bununla aynı değilse eklenti (parca.py) durdurur
/** Eklentinin (parca.py) günlüğü: dosyaya eklenen parçaların [sırası, eklenince dosyanın boyu]. Yarım satır sayılmaz. */
function journal(part) {
  try { return fs.readFileSync(part + '.lu', 'latin1').split('\n').slice(0, -1).map((l) => l.split(' ').map(Number)).filter(([n, s]) => n > 0 && s > 0); } catch { return []; }
}

/** Videoyu kendi çalışma klasörüne indirir; dosyayı kalıcı adına yönetici taşır. */
class MediaTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.stopped = false; this.child = null; this.outputs = []; }
  /** Çıktı borusu kapanınca yt-dlp bir sonraki ilerleme satırında kendisi durur; dosyaya parça eklerken kesilmez. */
  stop() {
    this.stopped = true; const c = this.child; if (!c) return;
    c.stdout.destroy(); setTimeout(() => killTree(c), 1500);
  }

  /** Bu videoya düşen hız sınırı (bayt/sn, 0: sınırsız). İnerken de değişir. */
  limit(rate) { this.rate = rate; const c = this.child; if (c && c.pace && c.exitCode === null) c.pace(rate); }

  // ── Canlı yayın: boyu bilinmez, kaldığı yerden sürmez; durdurmak kaydı bitirmek demektir ──
  /** Kaydın yazıldığı dosya: [yol, boy]. Dosyayı FFmpeg yazar, ne kadar yazdığını söylemez. */
  taken() {
    let best = [null, 0]; const dir = this.item.partPath;
    try { for (const f of fs.readdirSync(dir)) if (f.startsWith('v-') && !f.includes('.temp.')) { const p = path.join(dir, f), n = fs.statSync(p).size; if (n > best[1]) best = [p, n]; } } catch {}
    return best;
  }
  /** Kaydı bitirir; o ana kadar yazılan bölüm dosya olur. Kayıtta bir şey yoksa false döner, indirme olağan biçimde durur. */
  finish() {
    if (this.over) return true; // zaten bitti, dosyaya çevriliyor
    if (!this.item.onair || this.stopped || !this.child || !this.taken()[1]) return false;
    this.over = true; killTree(this.child); return true;
  }
  /** Kaydı her oynatıcının açtığı dosyaya çevirir. done: yt-dlp'nin bitirdiği dosya; yoksa yarıda kesilen alınır. Hiç kayıt yoksa null. */
  async wrap(done) {
    this.over = true;
    const src = done || this.taken()[0], q = (this.item.media || {}).quality, audio = AUDIO.includes(q); if (!src) return null;
    const own = path.extname(src.replace(/\.part$/, '')).toLowerCase(), to = (ext) => path.join(path.dirname(src), 'kayit' + ext), copy = ['-map', '0:v?', '-map', '0:a?', '-c', 'copy'];
    const h = await fs.promises.open(src, 'r'), b = Buffer.alloc(4); try { await h.read(b, 0, 4, 0); } finally { await h.close(); }
    const real = b[0] === 0x47 ? '.ts' : b.readUInt32BE(0) === 0x1a45dfa3 ? (own === '.webm' ? own : '.mkv') : ''; if (done && (!real || real === own)) return done;
    // Ses isteyene ses verilir; aslı kopyalanamıyorsa çevrilir. Kendi türünde açılabilen kayıt türünü korur (radyo yayını .mp3 kalır).
    const ways = q === 'mp3' ? [['.mp3', ['-vn', '-c:a', 'libmp3lame', '-q:a', '0']]] : audio ? [['.m4a', ['-vn', '-c:a', 'copy']], ['.m4a', ['-vn', '-c:a', 'aac', '-b:a', '192k']]] : [[/^\.(mp3|m4a|aac|ogg|opus|flac|webm|mkv)$/.test(own) ? own : '.mp4', copy], ['.mkv', copy]];
    this.item.phase = 'merging';
    try {
      for (const [ext, how] of ways) {
        if (await this.ffmpeg(['-y', '-nostdin', '-v', 'error', '-i', src, ...how, ...(/\.(mp4|m4a)$/.test(ext) ? ['-movflags', '+faststart'] : []), to(ext)])) return to(ext);
        if (this.stopped) return null; await fs.promises.rm(to(ext), { force: true, maxRetries: 5 }).catch(() => {});
      }
    } finally { this.item.phase = null; }
    const raw = path.join(path.dirname(src), 'v-kayit' + (real || own || '.mp4')); if (raw !== src) await moveFile(src, raw); return raw; // çevrilemeyen kayıt da atılmaz (diskte yer kalmamış olabilir)
  }
  ffmpeg(args) {
    return new Promise((ok) => {
      let c; try { c = this.child = spawn(this.ctx.tools.ffmpeg, args, { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ok(false); }
      c.on('error', () => ok(false)); c.on('close', (code) => ok(code === 0 && !this.stopped));
    });
  }

  /**
   * Yarım kalan indirmenin klasörünü sürdürülebilir hale getirir. Parçalı dosya, eklendiği kesin olan son parçaya geri sarılır.
   * Arada bilgisayar kapandıysa yalnızca diske işlendiği bilinen bölümler (item.mark) kalır. Canlı yayının kaydı bir daha inmez: orada hiçbir dosya atılmaz.
   */
  async repair(dir) {
    const it = this.item, live = !!it.onair, old = it.mark || {}, sure = Math.abs(old.boot - this.ctx.boot) < 10, files = old.files || {}, all = await fs.promises.readdir(dir), at = (f) => path.join(dir, f);
    const half = (f) => /^ham-.*\.tmp/.test(f), names = all.filter((f) => !half(f)); for (const f of all.filter(half)) await fs.promises.rm(at(f), { force: true, maxRetries: 5 }); // yarım altyazı baştan iner
    const size = (f) => fs.promises.stat(at(f)).then((s) => s.size, () => 0);
    const rm = async (f) => { delete files[f]; await fs.promises.rm(at(f), { force: true, maxRetries: 5 }); };
    const cut = async (f, n) => { if (n < 1) return rm(f); await fs.promises.truncate(at(f), n); if (files[f]) files[f][1] = Math.min(files[f][1], n); };
    const ends = new Map(), kept = new Set(), waits = (f) => sure && names.includes(f + KEPT); // önceki denemede ayrılıp denetlenememiş
    const keep = async (f, from, to) => { const b = Buffer.alloc(to - from), h = await fs.promises.open(at(f), 'r'); try { await h.read(b, 0, b.length, from); } finally { await h.close(); } await fs.promises.writeFile(at(f + KEPT), b); kept.add(f + KEPT); };
    for (const base of new Set(names.filter((f) => /\.(ytdl|part\.lu)$/.test(f)).map((f) => f.replace(/\.(ytdl|part\.lu)$/, '')))) {
      const part = base + '.part', max = await size(part), log = (sure ? journal(at(part)) : [files[part] || []]).filter(([n, s]) => n > 0 && s <= max);
      let end = log.pop(); const before = !end ? 0 : log.length ? log[log.length - 1][1] : end[0] === 1 ? 0 : end[2] > 0 ? end[2] : -1; // son parçadan önce dosyanın boyu
      if (end && before > 0 && !log.length) log.push([end[0] - 1, before]);
      if (it.renewed && end && before >= 0 && !waits(part)) { await keep(part, before, end[1]); end = log.pop(); if (files[part] && end && files[part][1] > end[1]) files[part] = end; }
      ends.set(part, end ? end[0] : 0);
      if (!end) { for (const f of [part, part + '.lu', base + '.ytdl']) await rm(f); continue; }
      let state; try { state = JSON.parse(fs.readFileSync(at(base + '.ytdl'), 'utf8')).downloader; } catch {}
      await cut(part, end[1]); await fs.promises.writeFile(at(part + '.lu'), [...log, end].map(([n, s]) => `${n} ${s}\n`).join(''));
      await fs.promises.writeFile(at(base + '.ytdl'), JSON.stringify({ downloader: { ...state, current_fragment: { index: end[0] } } }));
    }
    for (const f of names) {
      const frag = FRAG.exec(f), n = files[f] ? files[f][1] : 0;
      if (f.endsWith(KEPT)) { if (!sure && !kept.has(f)) await rm(f); continue; }
      // Bağlantı değişmişse inmiş tek parçalar da atılır: yanlış bağlantıdan gelmiş olabilirler.
      if (frag ? !sure || it.renewed || frag[1] <= ends.get(f.slice(0, frag.index)) : !sure && !live && !/\.(part|ytdl|lu)$/.test(f) && n !== await size(f)) await rm(f);
      // Tamamı inmiş ama adı değişmemiş parçada yt-dlp "416" alıp takılıyor; bir bayt eksik bırakınca kalanı isteyip bitiriyor.
      else if (f.endsWith('.part') && !ends.has(f)) { const s = await size(f), to = (sure ? s : live ? Math.min(n || s, s) : n <= s ? n : 0) - 1; await cut(f, to); if (it.renewed && to > 0) await keep(f, Math.max(0, to - 65536), to); }
    }
    for (const f of Object.keys(files)) if (!names.includes(f)) delete files[f];
    it.mark = { boot: this.ctx.boot, files };
  }

  /** Diske işlenecek dosyalar ve işlendiğinde nereye kadar güvenli sayılacakları. */
  points() {
    const { partPath: dir, mark } = this.item; if (!dir || !mark) return [];
    const names = fs.readdirSync(dir), out = [];
    for (const f of names) {
      if (FRAG.test(f) || /\.(ytdl|lu|eski)$|\.temp\.|\.tmp\b/.test(f)) continue;
      const p = path.join(dir, f), parts = names.includes(f + '.lu');
      if (!parts && f.endsWith('.part') && names.includes(f.slice(0, -5) + '.ytdl')) continue; // eklentisiz parçalı dosyanın nereye dek sağlam olduğu bilinemez
      let end; try { const j = parts && journal(p); end = !j ? [0, fs.statSync(p).size] : j.length > 1 ? [...j.pop(), j.pop()[1]] : j.pop(); } catch {} // o sırada adı değişmiş olabilir
      if (end && end[1] && !(mark.files[f] && mark.files[f][1] === end[1])) out.push([f, p, end]);
    }
    return out;
  }
  async checkpoint() { for (const [f, p, end] of this.points()) { const h = await fs.promises.open(p, 'r+'); try { await h.datasync(); } finally { await h.close(); } this.item.mark.files[f] = end; } }
  checkpointNow() { for (const [f, p, end] of this.points()) { const h = fs.openSync(p, 'r+'); try { fs.fdatasyncSync(h); } finally { fs.closeSync(h); } this.item.mark.files[f] = end; } }

  async run() {
    const it = this.item, ctx = this.ctx, m = it.media || {}, audio = AUDIO.includes(m.quality);
    await ctx.tools.ensure();
    const work = await ctx.workDir(it), part = m.from || m.to;
    if (it.renewed && !(await fs.promises.readdir(work)).length) { delete it.renewed; delete it.len; }
    await this.repair(work);
    if (this.stopped) throw new LuError('aborted');
    const args = [...(await baseArgs(ctx, it, it.url)), ...formatArgs(m.quality, it.url), '--no-playlist', '--continue', '--newline', '--progress', '--no-simulate', '-N', String(Math.min(16, ctx.connections(it))),
      // Eksik parçayı sessizce atlayıp kesik video bırakma; kullanıcı yine de isterse m.gaps ile atlanır.
      m.gaps ? '--skip-unavailable-fragments' : '--abort-on-unavailable-fragments',
      '--progress-template', 'download:LU|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(info.format_id)s',
      '--print', 'before_dl:LUNAME|%(filesize,filesize_approx)s|%(duration)s|%(is_live)s|%(title)s', '--print', 'after_move:LUFILE|%(filepath)s',
      '-P', work, '-o', 'v-%(format_id).60B.%(ext)s'];
    if (m.chapters) args.push('--embed-chapters');
    if (m.thumbnail) args.push('--embed-thumbnail');
    if (part) args.push('--download-sections', `*${m.from || '0'}-${m.to || 'inf'}`);
    if (it.renewed && it.len && !part) { const d = Math.max(2, it.len / 100); args.push('--match-filters', `duration >? ${it.len - d} & duration <? ${it.len + d}`); }
    if (this.rate) args.push('--limit-rate', String(Math.max(1024, Math.floor(this.rate)))); // eklenti çalışmazsa

    const langs = audio ? [] : ctx.subLangs(it), { subsAuto, subsMode } = ctx.settings();
    // Altyazıyı eklenti (parca.py) seçip arka planda indirir. Eklenti çalışmazsa yt-dlp kendisi iner; o zaman altyazı hatası videoyu düşürebildiğinden altyazısız yinelenir.
    const env = langs.length ? { LU_ALTYAZI: JSON.stringify({ langs: langs.map(subs.aliases), known: [...subs.KNOWN.keys()], auto: subsAuto }) } : {};
    const want = langs.length ? ['--write-subs', ...(subsAuto ? ['--write-auto-subs'] : []), '--sub-langs', langs.map((l) => l.replace(/[^\w-]/g, '.') + '.*').join(',')] : [];
    let title = '', file = null;
    if (it.onair) { file = await this.wrap(); if (this.stopped) throw new LuError('aborted'); if (!file) { delete it.onair; this.over = false; } } // uygulama kayıt sürerken kapanmış: baştan başlamak eldekini silerdi
    const go = async (more) => {
      const f = await withSession(ctx, it, it.url, (session) => this.once([...args, ...more, ...session, '--', it.url], (t) => { title = t; }, env));
      if (!fs.existsSync(f)) throw (await ctx.tools.works(ctx.tools.ffmpeg, '-version')) ? new LuError('media', 'dosya bulunamadı', { fatal: true }) : barred(new Error('ffmpeg')); // FFmpeg çalışmıyorsa yt-dlp sesi görüntüyle birleştirmeden, hata da vermeden biter
      return f;
    };
    file ||= await lively(ctx, () => go(want).catch((e) => { if (want.length && /subtitle/i.test(e.message) && !this.stopped) return go([]); throw e; })).catch(async (e) => { await this.checkpoint().catch(() => {}); throw e; });
    let extras = langs.length && !it.onair ? await this.subtitles(work, file, langs) : [];
    if (extras.length && subsMode !== 'file' && await this.embed(file, extras) && subsMode === 'embed') extras = [];
    if (this.stopped) throw new LuError('aborted');
    const st = await fs.promises.stat(file), ext = path.extname(file);
    const own = it.nameFixed ? it.name.replace(new RegExp(`\\${ext}$`, 'i'), '') : title || stem(file);
    it.name = sanitizeName(tidy(own) + ext); it.size = it.downloaded = st.size; for (const k of ['mark', 'renewed', 'len']) delete it[k];
    this.outputs = [file, ...extras];
  }

  /** İnen altyazılardan istenen dillerdekileri seçip .srt olarak yazar: [{ file, tail, lang, auto }]. Site altyazısı > sayfada görülen > otomatik oluşturulan. */
  async subtitles(work, main, langs) {
    const it = this.item, m = it.media || {}, from = span(m.from, 0), to = span(m.to, Infinity), found = [], came = new Set(), code = (l) => subs.langOf(l) || l;
    for (const f of await fs.promises.readdir(work)) {
      const raw = /^ham-(\d+|x)-([ma])-\d+$/.exec(f), own = !raw && f.startsWith(stem(main) + '.') && /\.([\w-]+)\.(vtt|srt|ass|ssa)$/i.exec(f); if (!raw && !own) continue;
      const cues = subs.parse(subs.decode(await fs.promises.readFile(path.join(work, f)))), said = raw ? langs[raw[1]] || '' : own[1];
      if (cues.length && !subs.images(cues)) { found.push({ lang: subs.settle(code(said), cues), auto: !!raw && raw[2] === 'a', rank: raw && raw[2] === 'a' ? 2 : 0, cues }); if (raw) came.add(raw[1]); }
    }
    for (const t of await this.ctx.tracks(it)) found.push({ lang: t.lang, auto: false, rank: 1, cues: subs.parse(t.text) });
    found.sort((a, b) => a.rank - b.rank || b.cues.length - a.cues.length);
    let list = langs.map((l) => found.find((x) => x.lang === code(l))).filter(Boolean);
    if (!list.length) { const free = found.filter((x) => !x.lang); if (free.length === 1) list = free; } // dili anlaşılmayan tek altyazı
    const out = [];
    for (const x of list) {
      const cues = m.from || m.to ? subs.cut(x.cues, from, to) : x.cues, file = path.join(work, `altyazi-${out.length}.srt`); if (!cues.length) continue;
      await fs.promises.writeFile(file, subs.write(cues)); out.push({ file, tail: (out.length ? '.' + x.lang : '') + '.srt', lang: x.lang, auto: x.auto });
    }
    // Sitede olduğu halde inmeyen altyazı kullanıcıya söylenir.
    const lost = [...new Set((this.offered || []).map((k) => k.split('-')[0]))].filter((i) => langs[i] && !came.has(i)).map((i) => langs[i]).filter((l) => !list.some((x) => x.lang === code(l)));
    it.subs = [...out.map(({ lang, auto }) => ({ lang, auto })), ...lost.map((l) => ({ lang: code(l), bad: true }))];
    return out;
  }

  /** Altyazıları videonun içine koyar. Olmazsa video olduğu gibi kalır, altyazı yanına ayrı dosya olarak konur. */
  async embed(file, list) {
    const ext = path.extname(file); if (!/^\.(mp4|m4v|mov|mkv)$/i.test(ext) || this.stopped) return false;
    const out = file.slice(0, -ext.length) + '.temp' + ext, codec = /mkv/i.test(ext) ? 'srt' : 'mov_text';
    const args = ['-y', '-nostdin', '-v', 'error', '-i', file, ...list.flatMap((x) => ['-i', x.file]), '-map', '0:v', '-map', '0:a?', ...list.flatMap((x, i) => ['-map', `${i + 1}:0`]), '-map', '0:s?', '-map', '0:t?', '-c', 'copy',
      ...list.flatMap(({ lang, auto }, i) => { const three = lang && Object.hasOwn(subs.CODES, lang) ? subs.CODES[lang].split(' ').pop() : 'und', name = (lang ? subs.nameIn(lang, lang) : '') + (auto ? ' (auto)' : ''); return [`-c:s:${i}`, codec, `-metadata:s:s:${i}`, `language=${three}`, ...(name ? [`-metadata:s:s:${i}`, `title=${name}`, `-metadata:s:s:${i}`, `handler_name=${name}`] : [])]; }),
      ...(codec === 'mov_text' ? ['-movflags', '+faststart'] : []), out];
    this.item.phase = 'merging';
    const done = await this.ffmpeg(args);
    this.item.phase = null;
    if (done) { try { await moveFile(out, file); return true; } catch {} }
    await fs.promises.rm(out, { force: true, maxRetries: 5 }).catch(() => {});
    return false;
  }

  /** yt-dlp'yi çalıştırır; canlı yayın yarıda kalırsa ya da bitirilirse o ana kadarki kaydı döndürür. */
  async once(args, named, env) {
    const it = this.item, t0 = steady();
    // Yayın bitmedi de bağlantı mı koptu? Arka arkaya kısacık kopan yayının peşine düşülmez.
    const lost = () => !this.over && (this.stuck || LOST.test(this.tail)) && (!it.again || steady() - t0 > 60000);
    let done, why;
    try { done = await this.launch(args, named, env); if (!it.onair) return done; } catch (e) { if (!it.onair || this.stopped) throw e; why = e; }
    const broke = lost(), asked = this.over, file = await this.wrap(done);
    if (!file) { this.over = false; throw asked || this.stopped ? new LuError('aborted') : why; }
    this.broke = broke; return file;
  }
  /** Süreci başlatır, ilerlemesini izler, çıkan dosyanın yolunu döndürür. */
  launch(args, named, env) {
    const it = this.item, ctx = this.ctx;
    let base = 0, last = 0, total = 0, expected = 0, fmt = null, file = '', err = '', buf = '';
    let grew = steady(); this.tail = '';
    const watch = setInterval(() => {
      if (!it.onair || this.over || it.phase) return; const n = this.taken()[1], now = steady();
      if (n > last) { ctx.onBytes(it, n - last); it.downloaded = last = n; grew = now; } else if (now - grew > ((last && ctx.idle) || 180000) && !this.stuck) { this.stuck = true; killTree(this.child); } // yayın durmuş ama bittiği söylenmemiş
    }, 500);
    const line = (l) => {
      if (l.startsWith('LU|')) {
        const [, state, got, all, id] = l.split('|'), g = Number(got) || 0, t = Number(all) || 0;
        // Yarım kalan parçadan sürünce ilk satır eskiden inmiş baytları da bildirir; onları yeni inmiş sayma.
        if (id !== fmt) { if (fmt !== null) base += total || last; fmt = id; last = g; total = 0; }
        if (g > last) ctx.onBytes(it, g - last);
        last = Math.max(last, g); total = t || total;
        it.downloaded = base + last;
        it.size = Math.max(expected, base + total) || -1;
        if (it.size > 0) it.size = Math.max(it.size, it.downloaded);
        it.phase = state === 'finished' ? 'merging' : null;
        if (it.phase) this.checkpoint().catch(() => {});
      } else if (l.startsWith('LUNAME|')) {
        const [, size, sec, live, ...name] = l.split('|'); if (live !== 'True') delete it.onair; else if (!it.onair) { it.onair = true; this.ctx.keep(); } // canlı yayın olduğu hemen kayda geçer: kapanırsa eldeki kayıt oradan kurtarılır
        expected = Number(size) || 0; if (Number(sec) > 0 && !it.renewed) it.len = Number(sec);
        named(name.join('|').trim());
        if (!it.nameFixed && name.join('').trim()) it.name = tidy(name.join('|').trim());
        if (expected) it.size = expected;
        ctx.onBytes(it, 0);
      } else if (l.startsWith('LUFILE|')) file = l.slice(7).trim();
      else if (l.startsWith('LUSUBS|')) this.offered = l.slice(7).trim().split(',').filter(Boolean);
    };
    return new Promise((resolve, reject) => {
      if (this.stopped) { clearInterval(watch); return reject(new LuError('aborted')); }
      let c; try { c = this.child = launch(ctx, args, env, this.rate); } catch (e) { clearInterval(watch); return reject(e); }
      c.stdout.setEncoding('utf8').on('data', (d) => { buf += d; const ls = buf.split(/\r?\n/); buf = ls.pop(); ls.forEach(line); });
      c.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-8000); });
      c.on('error', (x) => { clearInterval(watch); reject(barred(x)); });
      c.on('close', (code) => {
        clearInterval(watch); if (buf) line(buf); this.tail = err.slice(-1500);
        it.phase = null;
        if (this.stopped) reject(new LuError('aborted'));
        else if (code === 0 && file) resolve(file);
        else if (code === 0 && it.renewed) reject(new LuError('differs', null, { fatal: true })); // süresi başka: --match-filters atlamış
        else reject(this.stuck ? new LuError('timeout') : explain(err)); // hiç başlamadan takılan kayıt yeniden denenir
      });
    });
  }
}

module.exports = { MediaTask, inspect, launch, baseArgs, formatArgs, explain, tidy, cookieText, COOKIE_FILE };
