'use strict';
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { MEDIA_HOSTS } = require('./links');
const { LuError, sanitizeName, trimEnd } = require('./util');

async function baseArgs(ctx, item, url) {
  const a = ['--ignore-config', '--no-warnings', '--no-update', '--ffmpeg-location', ctx.tools.ffdir, '--socket-timeout', '30',
    // YouTube imza çözümü bir JS çalıştırıcısı ister; uygulamanın kendi Node'u kullanılır.
    '--js-runtimes', `node:${process.execPath}`,
    // Boş değer yt-dlp'ye "doğrudan bağlan" demektir; ortam değişkenine düşmesin.
    '--proxy', (await ctx.proxy(url)) || ''];
  const h = item.headers || {};
  if (h['User-Agent']) a.push('--user-agent', h['User-Agent']);
  if (h.Referer) {
    a.push('--referer', h.Referer);
    // Oynatıcı yayını sayfadan istediği için tarayıcı Origin de gönderir; bazı yayın sunucuları bunu denetler.
    if (/\.(m3u8|mpd)$/i.test(new URL(url).pathname)) { try { a.push('--add-headers', 'Origin:' + new URL(h.Referer).origin); } catch {} }
  }
  return a;
}
const env = () => ({ ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' });

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } }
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
  if (/\bdrm\b/i.test(msg)) return fatal('drm');
  if (/no space left|not enough space/i.test(msg)) return fatal('space');
  if (/cookie(s)? database|dpapi|decrypt.*cookie|cookie.*decrypt/i.test(msg)) return fatal('cookies');
  if (/fragment.*(not found|unable to continue|unavailable)/i.test(msg)) return fatal('fragment');
  if (/unsupported url|no video formats|no video could|no media found/i.test(msg)) return fatal('novideo');
  if (/sign in|log ?in\b|logged in|--cookies|private video|members-only|not a bot|registered users/i.test(msg)) return fatal('login');
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return fatal('http', { status });
  if (status || /timed? ?out|connection|getaddrinfo|name or service|name resolution|resolve host|unreachable|incompleteread|unable to connect|disconnected|\bEOF\b/i.test(msg)) return new LuError('network', msg);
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
/**
 * run'ı gerekirse oturum çerezleriyle çalıştırır. Büyük sitelerde çerez ancak site giriş isteyince
 * kullanılır; diğerlerinde yayın çoğu kez oturuma bağlı olduğu için baştan verilir.
 */
async function withSession(ctx, item, url, run) {
  const jar = item.jar || [], browser = ctx.settings().cookiesBrowser;
  const denied = (e) => e.code === 'login' || (e.code === 'http' && [401, 403].includes(e.status));
  if (!jar.length) return run(browser ? ['--cookies-from-browser', browser] : []);
  if (MEDIA_HOSTS.test(new URL(url).hostname)) { try { return await run([]); } catch (e) { if (!denied(e)) throw e; } }
  const file = path.join(ctx.tools.dir, COOKIE_FILE + crypto.randomUUID() + '.txt');
  try { await fs.promises.writeFile(file, cookieText(jar), { mode: 0o600 }); return await run(['--cookies', file]); }
  finally { await fs.promises.rm(file, { force: true, maxRetries: 3 }).catch(() => {}); }
}

/** Sayfadaki videoyu ya da oynatma listesini inceler; seçilebilir kaliteleri döndürür. */
async function inspect(ctx, { url, headers, jar }) {
  await ctx.tools.ensure();
  const at = new URL(url), one = /(^|\.)youtube\.com$/.test(at.hostname) && at.searchParams.get('v') && at.searchParams.get('list');
  const base = await baseArgs(ctx, { headers }, url);
  const out = await withSession(ctx, { jar }, url, (session) => new Promise((resolve, reject) => {
    const c = spawn(ctx.tools.ytdlp, [...base, ...session, '-J', one ? '--no-playlist' : '--yes-playlist', '--flat-playlist', '--playlist-end', '500', '--', url], { env: env(), windowsHide: true, detached: process.platform !== 'win32' });
    let o = '', e = '';
    const t = setTimeout(() => { killTree(c); reject(new LuError('timeout')); }, 90000);
    c.stdout.setEncoding('utf8').on('data', (d) => { o += d; });
    c.stderr.setEncoding('utf8').on('data', (d) => { e = (e + d).slice(-64000); });
    c.on('error', (x) => { clearTimeout(t); reject(new LuError('tools', x.message)); });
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
    const height = Math.round(Number(x.height)); if (!(height > 0) || x.vcodec === 'none') continue;
    const size = len(x) ? len(x) + (x.acodec === 'none' ? audio : 0) : 0;
    if (size >= (heights.get(height) || 0)) heights.set(height, size);
  }
  return {
    playlist: false, title: j.title || '', duration: j.duration || 0, uploader: j.uploader || '',
    thumbnail: /^https:/.test(j.thumbnail || '') ? j.thumbnail : '',
    heights: [...heights].sort((a, b) => b[0] - a[0]).map(([height, size]) => ({ height, size })),
    audioSize: audio,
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
  return ['-f', 'bv*+ba/b', '-S', `res${/^\d{3,4}$/.test(q) ? ':' + q : ''},vcodec:h264,acodec:m4a`,
    // YouTube'un 4K'sı VP9'dur, onu MKV taşısın. Diğer yayınlarda ses türü bilinmese de MP4 her yerde açılır.
    '--merge-output-format', /(^|\.)(youtube(-nocookie)?\.com|youtu\.be)$/.test(hostOf(url)) ? 'mp4/mkv' : 'mp4'];
}

/** Videoyu kendi çalışma klasörüne indirir; dosyayı kalıcı adına yönetici taşır. */
class MediaTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.stopped = false; this.child = null; this.outputs = []; }
  stop() { this.stopped = true; killTree(this.child); }

  async run() {
    const it = this.item, ctx = this.ctx, m = it.media || {}, audio = AUDIO.includes(m.quality);
    await ctx.tools.ensure();
    const work = await ctx.workDir(it);
    if (this.stopped) throw new LuError('aborted');
    const args = [...(await baseArgs(ctx, it, it.url)), ...formatArgs(m.quality, it.url), '--no-playlist', '--continue', '--newline', '--progress', '--no-simulate', '-N', String(Math.min(16, ctx.connections(it))),
      // Eksik parçayı sessizce atlayıp kesik video bırakma; kullanıcı yine de isterse m.gaps ile atlanır.
      m.gaps ? '--skip-unavailable-fragments' : '--abort-on-unavailable-fragments',
      '--progress-template', 'download:LU|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(info.format_id)s',
      '--print', 'before_dl:LUNAME|%(filesize,filesize_approx)s|%(title)s', '--print', 'after_move:LUFILE|%(filepath)s',
      '-P', work, '-o', 'v-%(format_id).60B.%(ext)s'];
    if (m.subs && !audio) args.push('--sub-langs', m.subs, '--embed-subs');
    if (m.chapters) args.push('--embed-chapters');
    if (m.thumbnail) args.push('--embed-thumbnail');
    if (m.from || m.to) args.push('--download-sections', `*${m.from || '0'}-${m.to || 'inf'}`);
    const rate = Math.min(...ctx.limiters.map((l) => l.rate || Infinity));
    if (Number.isFinite(rate)) args.push('--limit-rate', String(Math.max(1024, Math.floor(rate))));

    let title = '';
    const file = await withSession(ctx, it, it.url, (session) => this.once([...args, ...session, '--', it.url], (t) => { title = t; }));
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st) throw new LuError('media', 'dosya bulunamadı', { fatal: true });
    const ext = path.extname(file), stem = (p) => path.basename(p, path.extname(p));
    const own = it.nameFixed ? it.name.replace(new RegExp(`\\${ext}$`, 'i'), '') : title || stem(file);
    it.name = sanitizeName(tidy(own) + ext); it.size = it.downloaded = st.size;
    this.outputs = [file, ...(await fs.promises.readdir(work)).filter((f) => /\.(vtt|srt|ass|lrc|ttml)$/i.test(f) && f.startsWith(stem(file))).map((f) => path.join(work, f))];
  }

  /** yt-dlp'yi çalıştırır, ilerlemesini izler, çıkan dosyanın yolunu döndürür. */
  once(args, named) {
    const it = this.item, ctx = this.ctx;
    let base = 0, last = 0, total = 0, expected = 0, fmt = null, file = '', err = '', buf = '';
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
      } else if (l.startsWith('LUNAME|')) {
        const [, size, ...name] = l.split('|'); expected = Number(size) || 0;
        named(name.join('|').trim());
        if (!it.nameFixed && name.join('').trim()) it.name = tidy(name.join('|').trim());
        if (expected) it.size = expected;
        ctx.onBytes(it, 0);
      } else if (l.startsWith('LUFILE|')) file = l.slice(7).trim();
    };
    return new Promise((resolve, reject) => {
      if (this.stopped) return reject(new LuError('aborted'));
      const c = (this.child = spawn(ctx.tools.ytdlp, args, { env: env(), windowsHide: true, detached: process.platform !== 'win32' }));
      c.stdout.setEncoding('utf8').on('data', (d) => { buf += d; const ls = buf.split(/\r?\n/); buf = ls.pop(); ls.forEach(line); });
      c.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-8000); });
      c.on('error', (x) => reject(new LuError('tools', x.message)));
      c.on('close', (code) => {
        if (buf) line(buf);
        it.phase = null;
        if (this.stopped) reject(new LuError('aborted'));
        else if (code === 0 && file) resolve(file);
        else reject(explain(err));
      });
    });
  }
}

module.exports = { MediaTask, inspect, formatArgs, explain, tidy, cookieText, COOKIE_FILE };
