'use strict';
const fs = require('fs');
const path = require('path');
const { Writable } = require('stream');
const ftp = require('basic-ftp');
const { LuError, sleep, sanitizeName, partSize, lost } = require('./util');
const { normalize, writeAll } = require('./http-task');
const certs = require('./certs');

const plain = (s) => { try { return decodeURIComponent(s); } catch { return s; } }; // "100%.zip" gibi kaçışsız yazılmış adlar

/** İnen bölümün son 64 KB'ı. */
async function tail(file, end) {
  const b = Buffer.alloc(Math.min(65536, end)), fh = await fs.promises.open(file, 'r');
  try { await fh.read(b, 0, b.length, end - b.length); } finally { await fh.close(); }
  return b;
}

/** FTP / FTPS: tek bağlantı, kaldığı yerden devam eder. */
class FtpTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.abort = new AbortController(); this.client = null; this.safe = null; this.torn = null; this.tls = false; this.norest = false; }
  stop() { this.abort.abort(); if (this.client) this.client.close(); }

  async run() {
    const it = this.item;
    for (let attempt = 1, best = it.downloaded; ; attempt++) {
      const known = certs.round();
      try { return await this.once(); }
      catch (e) {
        if (this.abort.signal.aborted) throw new LuError('aborted');
        if (certs.UNTRUSTED.test(e.code)) { certs.trustSystem(); if (certs.round() !== known) { attempt--; continue; } }
        // Sunucu şifreli bağlantı istiyor: hemen TLS ile yeniden bağlan.
        if (e instanceof ftp.FTPError && !this.tls && !/^ftps:/i.test(it.url) && /\b(tls|ssl)\b|encrypt|secure/i.test(e.message)) { this.tls = true; attempt = 0; continue; }
        // Sunucu ortadan başlatamıyor ya da dosya bu arada değişmiş: karıştırma, baştan indir.
        const norest = e instanceof ftp.FTPError && e.code >= 500 && e.code <= 504;
        if (!it.renewed && (e.code === 'differs' || (norest && this.from))) { it.downloaded = 0; this.norest ||= norest; attempt--; continue; }
        const err = this.torn ? new LuError('unplugged', this.torn.message, { fatal: true }) : e instanceof ftp.FTPError
          ? new LuError(e.code === 530 ? 'auth' : 'ftp', e.message, { fatal: [530, 550, 553].includes(e.code) })
          : normalize(e);
        if (it.downloaded > best) { best = it.downloaded; attempt = 1; }
        if (err.fatal || attempt > this.ctx.retries) throw err;
        await sleep(Math.min(20000, 500 * 2 ** attempt), this.abort.signal);
      } finally { if (this.client) this.client.close(); }
    }
  }

  /** O ana kadar inenleri diske işler (bkz. HttpTask.checkpoint). */
  async checkpoint() { const s = this.written(); if (s && (await this.settle(this.fh))) this.safe = s; else if (this.torn && this.client) this.client.close(); }
  async settle(fh) { try { await fh.datasync(); return true; } catch (e) { if (await lost(e, this.item.partPath)) this.torn = e; return false; } }
  checkpointNow() { const s = this.written(); if (s) { fs.fdatasyncSync(this.fh.fd); this.safe = s; } }
  written() { return this.fh ? { segments: [], downloaded: this.item.downloaded } : null; }

  async once() {
    const it = this.item; this.from = 0;
    const u = new URL(it.url);
    const saved = this.ctx.httpOptions(it).authFor(u.host), user = plain(u.username), pass = plain(u.password);
    let remote = plain(u.pathname);
    if (/[\r\n\0]/.test(remote + user + pass)) throw new LuError('url', null, { fatal: true }); // adrese gizlenmiş ikinci bir komut
    const c = (this.client = new ftp.Client(30000));
    const ftps = u.protocol === 'ftps:';
    await c.access({
      host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (ftps ? 990 : 21),
      user: user || (saved && saved.user) || 'anonymous',
      password: pass || (saved && saved.pass) || 'guest',
      secure: ftps && u.port !== '21' ? 'implicit' : ftps || this.tls,
      // ftp:// adresinde şifreleme zaten vaat edilmez; sunucunun kendi imzaladığı sertifika da düz metinden iyidir.
      ...(ftps ? {} : { secureOptions: { rejectUnauthorized: false } }),
    });
    const ask = (p) => c.size(p).catch((e) => { if (c.closed) throw e; return -1; }); // -1: sunucu boyutu söylemiyor
    let size = await ask(remote);
    if (size < 0) {
      // Adresteki yol, girince açılan klasöre göre yazılmış olabilir; tarayıcılar ve curl böyle okur.
      const home = await c.pwd().catch(() => '/'), n = home === '/' ? -1 : await ask(home + remote);
      if (n >= 0) { remote = home + remote; size = n; }
    }
    const had = it.partPath && it.downloaded;
    if (size < 0 && had) size = it.size; // o an yanıt alınamadı diye yarım dosya atılmaz
    if (had && it.renewed && it.size !== size) throw new LuError('differs', null, { fatal: true }); // yeni bağlantı başka bir dosyayı gösteriyor, inen kısım kalsın
    const start = had && it.size === size ? Math.max(0, Math.min(await partSize(it.partPath), it.downloaded)) : 0;
    if (!start) {
      Object.assign(it, { size, resumable: !this.norest, downloaded: 0, segments: [] }); delete it.renewed;
      await this.ctx.onMeta(it, { name: sanitizeName(path.posix.basename(remote)), type: '' });
    }
    it.downloaded = start;
    this.safe = { segments: [], downloaded: Math.min(start, this.safe ? this.safe.downloaded : start) };
    if (size > 0 && start === size && !it.renewed) return;
    // Biraz geriden başlanır; gelen, diskte duranla aynı değilse dosya başkadır ya da sunucu istenen yerden başlamıyordur.
    const known = start ? await tail(it.partPath, start) : Buffer.alloc(0);
    this.from = start - known.length;
    const fh = (this.fh = await fs.promises.open(it.partPath, start ? 'r+' : 'w'));
    let pos = start, back = known.length, late;
    try {
      const sink = new Writable({
        highWaterMark: 1 << 20,
        write: (chunk, _e, cb) => {
          (async () => {
            if (back) {
              const n = Math.min(back, chunk.length), at = known.length - back;
              if (!chunk.subarray(0, n).equals(known.subarray(at, at + n))) throw new LuError('differs', null, { fatal: true });
              back -= n; chunk = chunk.subarray(n); if (!back) delete it.renewed; if (!chunk.length) return;
            }
            for (const l of this.ctx.limiters) if (l.rate) await l.take(chunk.length, this.abort.signal);
            await writeAll(fh, chunk, chunk.length, pos);
            pos += chunk.length;
            it.downloaded = pos;
            this.ctx.onBytes(it, chunk.length);
          })().then(() => cb(), cb);
        },
      });
      // Uzun indirmede boş duran komut bağlantısını ağ sessizce düşürebilir: arada yoklanır, dosya tamamsa "bitti" yanıtı da uzun beklenmez.
      c.ftp.socket.setKeepAlive(true, 30000);
      await Promise.race([c.downloadTo(sink, remote, this.from), new Promise((ok) => sink.once('finish', () => { if (size > 0 && pos >= size) late = setTimeout(ok, 3000); }))]);
    } finally {
      clearTimeout(late);
      this.fh = null;
      if (!this.torn && pos !== size && (await this.settle(fh))) this.safe = { segments: [], downloaded: pos };
      if (this.torn) it.downloaded = this.safe.downloaded; // disk çekilmiş: yalnızca diske indiği kesin olan sayılır
      await fh.close().catch(() => {});
    }
    if (pos < size) throw new LuError('incomplete'); // fazlası: dosya sunucuda bu arada büyümüş
    it.size = pos;
  }
}

module.exports = { FtpTask };
