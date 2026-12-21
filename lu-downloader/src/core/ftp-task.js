'use strict';
const fs = require('fs');
const path = require('path');
const { Writable } = require('stream');
const ftp = require('basic-ftp');
const { LuError, sleep, sanitizeName } = require('./util');
const { normalize } = require('./http-task');

/** FTP / FTPS: tek bağlantı, kaldığı yerden devam eder. */
class FtpTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.abort = new AbortController(); this.client = null; }
  stop() { this.abort.abort(); if (this.client) this.client.close(); }

  async run() {
    for (let attempt = 1; ; attempt++) {
      const before = this.item.downloaded;
      try { return await this.once(); }
      catch (e) {
        if (this.abort.signal.aborted) throw new LuError('aborted');
        const err = e instanceof ftp.FTPError
          ? new LuError(e.code === 530 ? 'auth' : 'ftp', e.message, { fatal: [530, 550, 553].includes(e.code) })
          : normalize(e);
        if (this.item.downloaded > before) attempt = 1;
        if (err.fatal || attempt > this.ctx.retries) throw err;
        await sleep(Math.min(20000, 500 * 2 ** attempt), this.abort.signal);
      } finally { if (this.client) this.client.close(); }
    }
  }

  async once() {
    const it = this.item;
    const u = new URL(it.url);
    const saved = this.ctx.httpOptions(it).authFor(u.host);
    const c = (this.client = new ftp.Client(30000));
    await c.access({
      host: u.hostname, port: Number(u.port) || (u.protocol === 'ftps:' ? 990 : 21),
      user: decodeURIComponent(u.username) || (saved && saved.user) || 'anonymous',
      password: decodeURIComponent(u.password) || (saved && saved.pass) || 'guest',
      secure: u.protocol === 'ftps:' ? 'implicit' : false,
    });
    const remote = decodeURIComponent(u.pathname);
    const size = await c.size(remote).catch(() => -1);
    const fresh = !it.partPath || !it.downloaded || it.size !== size;
    if (fresh) {
      Object.assign(it, { size, resumable: true, downloaded: 0, segments: [] });
      await this.ctx.onMeta(it, { name: sanitizeName(path.posix.basename(remote)), type: '' });
    }
    const st = fresh ? null : await fs.promises.stat(it.partPath).catch(() => null);
    const start = st ? st.size : 0;
    it.downloaded = start;
    if (size > 0 && start === size) return;
    const fh = await fs.promises.open(it.partPath, start ? 'r+' : 'w');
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
    } finally { await fh.close(); }
    if (size >= 0 && pos !== size) throw new LuError('incomplete');
    it.size = pos;
  }
}

module.exports = { FtpTask };
