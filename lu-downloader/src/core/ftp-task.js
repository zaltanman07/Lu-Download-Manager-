'use strict';
const fs = require('fs');
const path = require('path');
const { Writable } = require('stream');
const ftp = require('basic-ftp');
const { LuError, sleep, sanitizeName } = require('./util');
const { normalize } = require('./http-task');

const plain = (s) => { try { return decodeURIComponent(s); } catch { return s; } }; // "100%.zip" gibi kaçışsız yazılmış adlar

/** FTP / FTPS: tek bağlantı, kaldığı yerden devam eder. */
class FtpTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.abort = new AbortController(); this.client = null; this.safe = null; this.tls = false; }
  stop() { this.abort.abort(); if (this.client) this.client.close(); }

  async run() {
    for (let attempt = 1; ; attempt++) {
      const before = this.item.downloaded;
      try { return await this.once(); }
      catch (e) {
        if (this.abort.signal.aborted) throw new LuError('aborted');
        // Sunucu şifreli bağlantı istiyor: hemen TLS ile yeniden bağlan.
        if (e instanceof ftp.FTPError && !this.tls && !/^ftps:/i.test(this.item.url) && /\b(tls|ssl)\b|encrypt|secure/i.test(e.message)) { this.tls = true; attempt = 0; continue; }
        const err = e instanceof ftp.FTPError
          ? new LuError(e.code === 530 ? 'auth' : 'ftp', e.message, { fatal: [530, 550, 553].includes(e.code) })
          : normalize(e);
        if (this.item.downloaded > before) attempt = 1;
        if (err.fatal || attempt > this.ctx.retries) throw err;
        await sleep(Math.min(20000, 500 * 2 ** attempt), this.abort.signal);
      } finally { if (this.client) this.client.close(); }
    }
  }

  /** O ana kadar inenleri diske işler (bkz. HttpTask.checkpoint). */
  async checkpoint() { const s = this.written(); if (s) { await this.fh.datasync(); this.safe = s; } }
  checkpointNow() { const s = this.written(); if (s) { fs.fdatasyncSync(this.fh.fd); this.safe = s; } }
  written() { return this.fh ? { segments: [], downloaded: this.item.downloaded } : null; }

  async once() {
    const it = this.item;
    const u = new URL(it.url);
    const saved = this.ctx.httpOptions(it).authFor(u.host), remote = plain(u.pathname), user = plain(u.username), pass = plain(u.password);
    if (/[\r\n\0]/.test(remote + user + pass)) throw new LuError('url', null, { fatal: true }); // adrese gizlenmiş ikinci bir komut
    const c = (this.client = new ftp.Client(30000));
    const ftps = u.protocol === 'ftps:';
    await c.access({
      host: u.hostname, port: Number(u.port) || (ftps ? 990 : 21),
      user: user || (saved && saved.user) || 'anonymous',
      password: pass || (saved && saved.pass) || 'guest',
      secure: ftps && u.port !== '21' ? 'implicit' : ftps || this.tls,
      // ftp:// adresinde şifreleme zaten vaat edilmez; sunucunun kendi imzaladığı sertifika da düz metinden iyidir.
      ...(ftps ? {} : { secureOptions: { rejectUnauthorized: false } }),
    });
    const size = await c.size(remote).catch(() => -1);
    const fresh = !it.partPath || !it.downloaded || it.size !== size;
    if (fresh) {
      Object.assign(it, { size, resumable: true, downloaded: 0, segments: [] });
      await this.ctx.onMeta(it, { name: sanitizeName(path.posix.basename(remote)), type: '' });
    }
    const st = fresh ? null : await fs.promises.stat(it.partPath).catch(() => null);
    const start = st ? Math.min(st.size, it.downloaded) : 0;
    it.downloaded = start;
    this.safe = { segments: [], downloaded: start };
    if (size > 0 && start === size) return;
    const fh = (this.fh = await fs.promises.open(it.partPath, start ? 'r+' : 'w'));
    let pos = start;
    try {
      const sink = new Writable({
        highWaterMark: 1 << 20,
        write: (chunk, _e, cb) => {
          (async () => {
            for (const l of this.ctx.limiters) if (l.rate) await l.take(chunk.length, this.abort.signal);
            await fh.write(chunk, 0, chunk.length, pos);
            pos += chunk.length;
            it.downloaded = pos;
            this.ctx.onBytes(it, chunk.length);
          })().then(() => cb(), cb);
        },
      });
      await c.downloadTo(sink, remote, start);
    } finally {
      this.fh = null;
      if (pos !== size) await fh.datasync().catch(() => {});
      await fh.close();
    }
    if (size >= 0 && pos !== size) throw new LuError('incomplete');
    it.size = pos;
  }
}

module.exports = { FtpTask };
