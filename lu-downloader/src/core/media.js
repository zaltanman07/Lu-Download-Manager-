'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { LuError } = require('./util');

async function baseArgs(ctx, item, url) {
  const proxy = await ctx.proxy(url);
  const a = ['--ignore-config', '--no-warnings', '--no-update', '--ffmpeg-location', ctx.tools.ffdir, '--socket-timeout', '30',
    // YouTube imza çözümü bir JS çalıştırıcısı ister; uygulamanın kendi Node'u kullanılır.
    '--js-runtimes', `node:${process.execPath}`];
  const s = ctx.settings();
  // Boş değer yt-dlp'ye "doğrudan bağlan" demektir; ortam değişkenine düşmesin.
  a.push('--proxy', proxy || '');
  if (s.cookiesBrowser) a.push('--cookies-from-browser', s.cookiesBrowser);
  const ref = item.headers && item.headers.Referer;
  if (ref) a.push('--referer', ref);
  if (item.headers && item.headers['User-Agent']) a.push('--user-agent', item.headers['User-Agent']);
  return a;
}
const env = () => ({ ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' });

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } }
}

function explain(stderr) {
  const line = stderr.split('\n').filter((l) => /ERROR/.test(l)).pop() || stderr.trim().split('\n').pop() || '';
  const msg = line.replace(/^ERROR:\s*/, '').replace(/\s*;?\s*please report this issue.*$/i, '').slice(0, 300);
  if (/drm/i.test(msg)) return new LuError('drm', msg, { fatal: true });
  if (/unsupported url|no video formats|no video could/i.test(msg)) return new LuError('novideo', msg, { fatal: true });
  if (/sign in|log ?in|cookies|private video|members-only|not a bot/i.test(msg)) return new LuError('login', msg, { fatal: true });
  return new LuError('media', msg, { fatal: true });
}

/** Sayfadaki videoyu ya da oynatma listesini inceler; seçilebilir kaliteleri döndürür. */
async function inspect(ctx, { url, headers }) {
  await ctx.tools.ensure();
  const args = [...(await baseArgs(ctx, { headers }, url)), '-J', '--flat-playlist', '--playlist-end', '500', '--', url];
  const out = await new Promise((resolve, reject) => {
    const c = spawn(ctx.tools.ytdlp, args, { env: env(), windowsHide: true, detached: process.platform !== 'win32' });
    let o = '', e = '';
    const t = setTimeout(() => { killTree(c); reject(new LuError('timeout')); }, 90000);
    c.stdout.setEncoding('utf8').on('data', (d) => { o += d; });
    c.stderr.setEncoding('utf8').on('data', (d) => { e += d; });
    c.on('error', (x) => { clearTimeout(t); reject(new LuError('tools', x.message)); });
    c.on('close', (code) => { clearTimeout(t); code === 0 ? resolve(o) : reject(explain(e)); });
  });
  let j; try { j = JSON.parse(out); } catch { throw new LuError('novideo'); }
  if (!j) throw new LuError('novideo');
  if (j._type === 'playlist') {
    const entries = (j.entries || []).filter(Boolean).map((v) => ({ url: v.url || v.webpage_url, title: v.title || v.id || v.url, duration: v.duration || 0 })).filter((v) => /^https?:/.test(v.url || ''));
    if (!entries.length) throw new LuError('novideo');
    return { playlist: true, title: j.title || '', entries };
  }
  const f = j.formats || [];
  const len = (x) => x.filesize || x.filesize_approx || 0;
  const audio = Math.max(0, ...f.filter((x) => x.vcodec === 'none' && x.acodec !== 'none').map(len));
  const heights = new Map();
  for (const x of f) {
    if (!x.height || x.vcodec === 'none') continue;
    const size = len(x) ? len(x) + (x.acodec === 'none' ? audio : 0) : 0;
    if (size >= (heights.get(x.height) || 0)) heights.set(x.height, size);
  }
  return {
    playlist: false, title: j.title || '', duration: j.duration || 0, uploader: j.uploader || '',
    thumbnail: /^https:/.test(j.thumbnail || '') ? j.thumbnail : '',
    heights: [...heights].sort((a, b) => b[0] - a[0]).map(([height, size]) => ({ height, size })),
    audioSize: audio,
    subtitles: Object.keys(j.subtitles || {}).filter((k) => k !== 'live_chat').slice(0, 60),
  };
}

function formatArgs(q = 'best') {
  if (q === 'mp3') return ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'];
  if (q === 'm4a') return ['-f', 'ba[ext=m4a]/ba/b', '-x', '--audio-format', 'm4a'];
  const h = /^\d{3,4}$/.test(q) ? `[height<=${q}]` : '';
  return ['-f', `bv*${h}+ba/b${h}/bv*+ba/b`, '-S', 'res,vcodec:h264,acodec:m4a', '--merge-output-format', 'mp4/mkv'];
}

class MediaTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.stopped = false; this.child = null; }
  stop() { this.stopped = true; killTree(this.child); }

  async run() {
    const it = this.item, ctx = this.ctx;
    await ctx.tools.ensure();
    if (this.stopped) throw new LuError('aborted');
    await fs.promises.mkdir(it.dir, { recursive: true });
    const m = it.media || {};
    const args = [...(await baseArgs(ctx, it, it.url)), ...formatArgs(m.quality), '--no-playlist', '--continue', '--windows-filenames', '--newline', '--progress',
      '--no-simulate', '-N', String(Math.min(16, ctx.connections(it))),
      '--progress-template', 'download:LU|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(info.format_id)s',
      '--print', 'before_dl:LUNAME|%(title)s', '--print', 'after_move:LUFILE|%(filepath)s',
      '-P', it.dir, '-o', '%(title).150B [%(id).40B].%(ext)s'];
    if (m.subs) args.push('--write-subs', '--sub-langs', m.subs, ...(['mp3', 'm4a'].includes(m.quality) ? [] : ['--embed-subs']));
    if (m.chapters) args.push('--embed-chapters');
    if (m.thumbnail) args.push('--embed-thumbnail');
    if (m.from || m.to) args.push('--download-sections', `*${m.from || '0'}-${m.to || 'inf'}`);
    const rate = Math.min(...ctx.limiters.map((l) => l.rate || Infinity));
    if (Number.isFinite(rate)) args.push('--limit-rate', String(Math.max(1024, Math.floor(rate))));
    args.push('--', it.url);

    let parts = 0, base = 0, last = 0, lastTotal = 0, fmt = '', file = '', err = '', buf = '';
    const line = (l) => {
      if (l.startsWith('LU|')) {
        const [, st, got, total, id] = l.split('|');
        const g = Number(got) || 0, t = Number(total) || 0;
        if (id !== fmt) { if (fmt) { base += lastTotal || last; parts++; } fmt = id; last = 0; }
        if (g > last) ctx.onBytes(it, g - last);
        last = g; lastTotal = t || lastTotal;
        it.downloaded = base + g;
        it.size = t ? base + t : it.size;
        if (st === 'finished') it.phase = 'merging'; else it.phase = null;
      } else if (l.startsWith('LUNAME|')) { it.name = l.slice(7).slice(0, 200); ctx.onBytes(it, 0); }
      else if (l.startsWith('LUFILE|')) file = l.slice(7).trim();
    };
    await new Promise((resolve, reject) => {
      const c = (this.child = spawn(ctx.tools.ytdlp, args, { env: env(), windowsHide: true, detached: process.platform !== 'win32' }));
      c.stdout.setEncoding('utf8').on('data', (d) => { buf += d; const ls = buf.split(/\r?\n/); buf = ls.pop(); ls.forEach(line); });
      c.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-8000); });
      c.on('error', (x) => reject(new LuError('tools', x.message)));
      c.on('close', (code) => {
        if (buf) line(buf);
        it.phase = null;
        if (this.stopped) reject(new LuError('aborted'));
        else if (code === 0 && file) resolve();
        else reject(explain(err));
      });
    });
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st) throw new LuError('media', 'dosya bulunamadı', { fatal: true });
    it.name = path.basename(file); it.path = file; it.size = it.downloaded = st.size;
  }
}

module.exports = { MediaTask, inspect, formatArgs };
