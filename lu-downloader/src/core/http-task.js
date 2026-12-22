'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { request, parseHead, httpError } = require('./http');
const { LuError, sleep } = require('./util');

const MIN_SPLIT = 128 * 1024; // bundan küçük parça bölünmez
const MIN_GAIN = 0.35; // sn: bitmesine bundan az kalan parçayı bölmek zaman kazandırmaz
const STALL_MS = 30000;
const AUTO_START = 16, AUTO_MAX = 32;
const TUNE_SETTLE = 600, TUNE_WINDOW = 1000; // ms: ısınma ve ölçüm süresi

/**
 * Tek bir HTTP indirmesi. Dosya önce tek bağlantıyla başlar (ayrı bir yoklama
 * isteği yok), sunucu parçalı indirmeyi destekliyorsa kalan en büyük parça
 * sürekli ikiye bölünür. Biten bağlantı boş durmaz, başka bir parçaya yardım eder.
 *
 * item.segments: [{ s: başlangıç, e: bitiş (dahil), p: sıradaki yazma konumu }]
 */
class HttpTask {
  constructor(item, ctx) {
    this.item = item;
    this.ctx = ctx; // { connections, limiters, retries, httpOptions, onMeta, onBytes }
    this.abort = new AbortController();
    this.workers = new Set();
    this.maxWorkers = 1;
    this.fh = null;
    this.error = null;
    this.badMirrors = new Set();
    this.turn = 0;
  }

  stop() { this.abort.abort(); for (const w of this.workers) w.kill(); }

  get remaining() { return this.item.segments.reduce((n, g) => n + Math.max(0, g.e - g.p + 1), 0); }

  async run() {
    const it = this.item;
    const watchdog = setInterval(() => {
      const now = Date.now();
      for (const w of this.workers) if (w.waitingSince && now - w.waitingSince > STALL_MS) w.kill(new LuError('timeout'));
    }, 2000);
    try {
      if (it.segments && it.segments.length && it.size > 0 && it.partPath && it.resumable) {
        const st = await fs.promises.stat(it.partPath).catch(() => null);
        if (!st || st.size !== it.size) this.reset();
      } else this.reset();

      await this.first();
      if (this.abort.signal.aborted) throw new LuError('aborted');
      if (this.error) throw this.error;
      if (it.size > 0 && it.segments.length && this.remaining > 0) throw new LuError('incomplete');
    } finally {
      clearInterval(watchdog); clearInterval(this.tuner);
      this.stopWorkersQuietly();
      if (this.fh) { await this.fh.close().catch(() => {}); this.fh = null; }
    }
  }

  stopWorkersQuietly() { for (const w of this.workers) w.kill(); }

  reset() {
    const it = this.item;
    it.segments = []; it.downloaded = 0; it.size = it.size > 0 && !it.resumable ? it.size : -1;
    it.etag = null; it.lastModified = null; it.resumable = null;
  }

  opts(extra) {
    return { ...this.ctx.httpOptions(this.item), signal: this.abort.signal, ...extra };
  }

  /** İlk bağlantıyı kurar; dosya bilgisini bu yanıttan öğrenir. */
  async first() {
    const it = this.item;
    let attempt = 0;
    for (;;) {
      const resuming = it.segments.length > 0;
      const seg = resuming ? it.segments.find((g) => g.p <= g.e) : null;
      if (resuming && !seg) return;
      const before = it.downloaded;
      try {
        const o = this.opts();
        o.headers = { ...o.headers, Range: `bytes=${seg ? seg.p : 0}-${seg ? seg.e : ''}` };
        if (seg) {
          const v = it.etag && !it.etag.startsWith('W/') ? it.etag : it.lastModified;
          if (v) o.headers['If-Range'] = v;
        }
        let { res, url } = await request(it.url, o);
        if (res.statusCode === 416 && !seg) {
          // Boş dosya ya da Range başlığını reddeden sunucu.
          res.destroy();
          const p = this.opts();
          ({ res, url } = await request(it.url, p));
        }
        if (res.statusCode >= 400) { res.destroy(); throw httpError(res); }
        const head = parseHead(res, url, it.url);
        if (seg && (!head.partial || head.size !== it.size || head.rangeStart !== seg.p)) {
          // Dosya sunucuda değişmiş: eski parçalarla karıştırma, baştan başla.
          res.destroy();
          if (this.fh) { await this.fh.close(); this.fh = null; }
          this.reset();
          continue;
        }
        it.finalUrl = url;
        if (!seg) {
          Object.assign(it, { size: head.size, resumable: head.resumable, etag: head.etag, lastModified: head.lastModified, type: head.type });
          await this.ctx.onMeta(it, head);
        }
        if (!this.fh) {
          this.fh = await fs.promises.open(it.partPath, seg ? 'r+' : 'w+');
          if (!seg && it.resumable) await this.allocate(it.size);
        }
        if (!it.resumable) { await this.plain(res, head); return; }
        if (!seg) it.segments = [{ s: 0, e: it.size - 1, p: 0 }];
        await this.pool(seg || it.segments[0], res);
        return;
      } catch (e) {
        if (this.abort.signal.aborted) throw new LuError('aborted');
        const err = normalize(e);
        if (it.downloaded > before) attempt = 0;
        if (err.fatal || ++attempt > this.ctx.retries) throw err;
        await sleep(backoff(attempt, err), this.abort.signal);
      }
    }
  }

  async allocate(size) {
    try { await this.fh.truncate(size); }
    catch (e) { throw normalize(e); }
  }

  /** Parça desteklemeyen sunucu: tek akış. */
  async plain(res, head) {
    const it = this.item;
    it.segments = [];
    it.downloaded = 0;
    await this.fh.truncate(0);
    let stream = res;
    if (head.encoded) {
      const enc = res.headers['content-encoding'].toLowerCase();
      const z = enc.includes('br') ? zlib.createBrotliDecompress() : enc.includes('deflate') ? zlib.createInflate() : zlib.createGunzip();
      res.once('close', () => { if (!res.complete) z.destroy(new LuError('incomplete')); });
      stream = res.pipe(z);
    }
    const w = this.makeWorker(null, res);
    let pos = 0;
    try {
      w.waitingSince = Date.now();
      for await (const chunk of stream) {
        w.waitingSince = 0;
        await this.throttle(chunk.length);
        await writeAll(this.fh, chunk, pos);
        pos += chunk.length;
        it.downloaded = pos;
        this.ctx.onBytes(it, chunk.length);
        w.waitingSince = Date.now();
      }
    } catch (e) {
      throw w.killError || e;
    } finally { this.workers.delete(w); res.destroy(); }
    if (!res.complete || (it.size >= 0 && !head.encoded && pos !== it.size)) throw new LuError('incomplete');
    it.size = pos;
  }

  makeWorker(seg, res) {
    const w = {
      seg, res, waitingSince: 0, killError: null,
      kill(err) { this.killError = err || null; if (this.res) this.res.destroy(err); },
    };
    this.workers.add(w);
    return w;
  }

  async throttle(n) {
    for (const l of this.ctx.limiters) if (l.rate) await l.take(n, this.abort.signal);
  }

  /** Bağlantı havuzu: ilk yanıtı kullanır, kalanları parça bölerek açar. */
  pool(seg, res) {
    this.maxWorkers = this.wanted();
    this.running = 0;
    this.lastError = null;
    return new Promise((resolve) => {
      this.finish = resolve;
      this.launch(seg, res);
      this.tuner = setInterval(() => this.tune(), 100);
    });
  }

  /** İstenen bağlantı sayısı: elle verilen ya da otomatik bulunan. */
  wanted() {
    const auto = this.ctx.auto && this.ctx.auto(this.item);
    if (!auto) { this.probe = null; return Math.max(1, this.ctx.connections(this.item)); }
    if (!this.probe) {
      const known = this.ctx.learned(this.item);
      this.probe = { n: known || AUTO_START, prev: 0, base: 0, done: !!known, t: 0, from: 0 };
    }
    return this.probe.n;
  }

  /**
   * En hızlı bağlantı sayısını arar: hızı ölçer, bağlantıyı artırır, yeniden ölçer.
   * Artış karşılığını veriyorsa sürer, vermiyorsa önceki sayıya döner ve sonucu site için hatırlar.
   */
  tune() {
    const p = this.probe, now = Date.now();
    if (!p || p.done || this.error || this.abort.signal.aborted) return;
    // Hız sınırı varken ya da sunucu bağlantı reddettiyse ölçüm anlamsız.
    if (this.cap) { p.done = true; return; }
    if (this.running < p.n || this.ctx.limiters.some((l) => l.rate)) { p.t = 0; return; }
    if (!p.t) { p.t = now; p.from = -1; return; }
    if (p.from < 0) { if (now - p.t >= TUNE_SETTLE) { p.t = now; p.from = this.item.downloaded; } return; }
    if (now - p.t < TUNE_WINDOW) return;
    const rate = ((this.item.downloaded - p.from) / (now - p.t)) * 1000;
    const end = (n) => { p.n = n; p.done = true; this.maxWorkers = n; this.ctx.learn(this.item, n); };
    if (p.prev && rate / p.base - 1 < Math.max(0.08, (p.n / p.prev - 1) * 0.35)) return end(p.prev);
    if (p.n >= AUTO_MAX) return end(p.n);
    if (this.remaining < rate * 2.5) { p.done = true; return; } // bitmek üzere, denemeye değmez
    p.prev = p.n; p.base = rate; p.n = Math.min(AUTO_MAX, Math.ceil(p.n * 1.4)); p.t = 0;
    this.fill();
  }

  /** Bağlantı sayısı çalışırken değiştirilebilir. */
  fill(rate) {
    if (!this.finish || this.error || this.abort.signal.aborted) return;
    this.maxWorkers = Math.min(this.cap || Infinity, this.wanted());
    while (this.running < this.maxWorkers) {
      const seg = this.nextSegment(rate);
      rate = 0; // yalnızca boşa çıkan bağlantı için geçerli
      if (!seg) break;
      this.launch(seg, null);
    }
    if (this.running === 0) this.finish();
  }

  /**
   * Sıradaki parça: önce sahipsiz olan, yoksa bitmesi en uzun sürecek olan bölünür.
   * Bölme noktası iki bağlantının ölçülen hızına göre seçilir ki ikisi birlikte bitsin;
   * böylece sonda tek bir yavaş bağlantı beklenmez. rate: işi alacak bağlantının hızı.
   */
  nextSegment(rate) {
    const it = this.item;
    const busy = new Map([...this.workers].map((w) => [w.seg, w]));
    const known = [...this.workers].map(rateOf).filter(Boolean);
    const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0;
    let best = null, bestTime = 0, bestRate = 1;
    for (const g of it.segments) {
      const left = g.e - g.p + 1;
      if (left <= 0) continue;
      const w = busy.get(g);
      if (!w) return g;
      if (left < MIN_SPLIT * 2) continue;
      const v = rateOf(w) || avg || 1, time = left / v;
      if (time > bestTime && (!avg || time > MIN_GAIN)) { best = g; bestTime = time; bestRate = v; }
    }
    if (!best) return null;
    const left = best.e - best.p + 1, mine = rate || avg || bestRate;
    const share = Math.min(0.95, Math.max(0.05, mine / (mine + bestRate)));
    const give = Math.min(left - MIN_SPLIT, Math.max(MIN_SPLIT, Math.floor(left * share)));
    const mid = best.e - give + 1;
    const fresh = { s: mid, e: best.e, p: mid };
    best.e = mid - 1;
    it.segments.splice(it.segments.indexOf(best) + 1, 0, fresh);
    this.compact(busy, fresh);
    return fresh;
  }

  /** Biten komşu parçaları birleştirir; liste büyük dosyalarda şişmez. */
  compact(busy, keep) {
    const segs = this.item.segments;
    for (let i = segs.length - 1; i > 0; i--) {
      const a = segs[i - 1], b = segs[i];
      if (a.p > a.e && b.p > b.e && !busy.has(a) && !busy.has(b) && b !== keep && a !== keep) {
        segs.splice(i - 1, 2, { s: a.s, e: b.e, p: b.e + 1 });
      }
    }
  }

  launch(seg, res) {
    const w = this.makeWorker(seg, res);
    w.firstEnd = seg.e; // ilk yanıtın istenen aralığı
    this.running++;
    this.work(w).catch((e) => {
      if (this.abort.signal.aborted) return;
      const err = normalize(e);
      // Başka bağlantılar çalışıyorsa sunucunun sınırına uy, indirmeyi düşürme.
      if (this.running > 1 && !['disk', 'space'].includes(err.code)) {
        this.cap = Math.max(1, this.running - 1);
        if (this.probe && err.code === 'http' && [429, 503, 509].includes(err.status)) this.ctx.learn(this.item, this.cap);
      }
      else this.error = err;
      if (this.error) this.stopWorkersQuietly();
    }).finally(() => {
      this.workers.delete(w);
      this.running--;
      if (this.abort.signal.aborted || this.error) { if (this.running === 0) this.finish(); }
      else this.fill(rateOf(w));
    });
  }

  /** Bağlantıları asıl adres ve aynalar arasında sırayla dağıtır (null = asıl adres). */
  pickMirror() {
    const list = [null, ...(this.item.mirrors || []).filter((m) => !this.badMirrors.has(m))];
    return list[++this.turn % list.length];
  }

  async work(w) {
    const it = this.item;
    const { seg } = w;
    let attempt = 0;
    while (seg.p <= seg.e) {
      const before = seg.p;
      try {
        if (w.res) w.end = w.firstEnd;
        else {
          w.end = seg.e;
          const o = this.opts();
          o.headers = { ...o.headers, Range: `bytes=${seg.p}-${seg.e}` };
          const mirror = this.pickMirror();
          if (mirror) {
            // Ayna sunucu: çerez/kimlik gönderilmez, boyut birebir tutmalı.
            const { Cookie, Authorization, ...clean } = o.headers;
            const got = await request(mirror, { ...o, headers: clean, auth: null }).catch(() => null);
            if (this.abort.signal.aborted) throw new LuError('aborted');
            const h = got && got.res.statusCode === 206 ? parseHead(got.res, mirror) : null;
            if (!h || !h.partial || h.size !== it.size || h.rangeStart !== seg.p) {
              if (got) got.res.destroy();
              this.badMirrors.add(mirror);
              continue;
            }
            w.res = got.res;
          } else {
            const v = it.etag && !it.etag.startsWith('W/') ? it.etag : it.lastModified;
            if (v) o.headers['If-Range'] = v;
            // Yönlendirilmiş adresi doğrudan kullan; hata verirse asıl adrese dön.
            const direct = it.finalUrl && it.finalUrl !== it.url && attempt === 0 && !o.headers.Cookie && !o.auth;
            const { res } = await request(direct ? it.finalUrl : it.url, o);
            if (res.statusCode >= 400) { res.destroy(); throw httpError(res); }
            const head = parseHead(res, it.finalUrl || it.url);
            if (!head.partial || head.rangeStart !== seg.p || head.size !== it.size) {
              res.destroy();
              throw new LuError('changed', null, { fatal: true });
            }
            w.res = res;
          }
        }
        // İlk bağlantı veri akıtmaya başlayınca diğerlerini aç.
        if (this.running < this.maxWorkers) setImmediate(() => this.fill());
        w.waitingSince = Date.now();
        for await (const raw of w.res) {
          w.waitingSince = 0;
          let chunk = raw;
          await this.throttle(chunk.length);
          const left = seg.e - seg.p + 1; // seg.e bölünmeyle küçülmüş olabilir
          if (left <= 0) break;
          if (chunk.length > left) chunk = chunk.subarray(0, left);
          await writeAll(this.fh, chunk, seg.p);
          const n = Math.min(chunk.length, seg.e - seg.p + 1);
          seg.p += n;
          it.downloaded += n;
          measure(w, n);
          this.ctx.onBytes(it, chunk.length);
          // Yanıt tam bu parçada bitiyorsa akışı sonuna kadar oku: bağlantı yeniden kullanılabilsin.
          if (seg.p > seg.e && w.end !== seg.e) break;
          w.waitingSince = Date.now();
        }
        w.waitingSince = 0;
        w.res = null;
        if (seg.p <= seg.e) throw new LuError('incomplete');
      } catch (e) {
        w.waitingSince = 0;
        if (w.res) { w.res.destroy(); w.res = null; }
        if (this.abort.signal.aborted) throw new LuError('aborted');
        if (this.error) return;
        const err = normalize(w.killError || e);
        w.killError = null;
        if (seg.p > before) attempt = 0;
        attempt++;
        const refused = err.code === 'http' && [403, 429, 503, 509].includes(err.status);
        if (refused && this.running > 1) throw err; // sunucu ek bağlantı istemiyor
        if (err.fatal && !(err.code === 'http' && attempt < 3)) throw err;
        if (attempt > this.ctx.retries) throw err;
        await sleep(backoff(attempt, err), this.abort.signal);
      }
    }
  }
}

/** Bağlantının son birkaç saniyedeki hızı (bayt/sn). */
function measure(w, n) {
  const now = Date.now();
  if (!w.t0) { w.t0 = now; w.n = 0; return; }
  w.n += n;
  if (now - w.t0 > 4000) { w.t0 += (now - w.t0) / 2; w.n /= 2; }
}
function rateOf(w) { const ms = w.t0 ? Date.now() - w.t0 : 0; return ms > 150 ? (w.n / ms) * 1000 : 0; }

async function writeAll(fh, buf, pos) {
  let off = 0;
  while (off < buf.length) {
    const { bytesWritten } = await fh.write(buf, off, buf.length - off, pos + off);
    off += bytesWritten;
  }
}

function backoff(attempt, err) {
  return err.retryAfter || Math.min(20000, 400 * 2 ** (attempt - 1)) * (0.75 + Math.random() * 0.5);
}

function normalize(e) {
  if (e instanceof LuError) return e;
  if (e.code === 'ENOSPC') return new LuError('space', e.message, { fatal: true });
  if (['EACCES', 'EPERM', 'EROFS', 'EISDIR', 'ENOENT', 'EIO', 'EFBIG', 'EINVAL'].includes(e.code)) return new LuError('disk', e.message, { fatal: true });
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(e.code || '')) return new LuError('tls', e.message, { fatal: true });
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') return new LuError('dns', e.message);
  if (e.code === 'ERR_INVALID_CHAR' || e.code === 'ERR_INVALID_URL') return new LuError('url', e.message, { fatal: true });
  return new LuError('network', e.message);
}

module.exports = { HttpTask, normalize, MIN_SPLIT, partName: (p) => path.basename(p) + '.lupart' };
