'use strict';
const fs = require('fs');
const { request, readBody, parseHead, refusal, httpError, decompress, isPage } = require('./http');
const { FILE_EXTS, extOf } = require('./categories');
const { LuError, sleep, sparse, markWeb, steady, partSize, lost } = require('./util');

const MIN_SPLIT = 128 * 1024; // bundan küçük parça bölünmez
const RESCUE_MS = 250, RETRY_MS = 150; // sonlarda, susan bağlantının kalanı / yanıtsız istek en erken bu kadar sonra boştakine geçer
const MIN_GAIN = 0.35; // sn: bitmesine bundan az kalan parçayı bölmek zaman kazandırmaz (çabuk yanıt veren sunucuda daha da azı, bkz. gain)
const STALL_MS = 15000; // veri akarken duran bağlantı bu kadar beklenir
const STALL_FAST = 6000; // diğer bağlantılar akarken takılan bağlantı bu kadar beklenir
const SILENT_MS = 8000, STEAL_MS = 2500; // hiç yanıt vermeyen bağlantı: başkaları akarken bu kadar beklenir / işsiz kalan bağlantı parçasını bu kadar sonra alabilir
const PROBE_MS = 3000; // hiçbir bağlantı akmıyorken uzun dinlenmeler bu aralıkla yoklanır: internet ya da sunucu geri gelince beklenmesin
const STALL_PLAIN = 120000; // kaldığı yerden sürmeyen indirmede koparmak baştan başlatır, sabırlı ol
const AUTO_START = 16, AUTO_MAX = 32;
const TUNE_SETTLE = 600, TUNE_WINDOW = 1000; // ms: ısınma ve ölçüm süresi
const MAX_GAP = 256 * 1024; // sıradaki parçaya ulaşmak için bu kadarını atlamak yeni istekten ucuzdur
// Gelenler blokta birikip topluca yazılır: hızlı hatta küçük küçük yazmak işlemciyi doyurur. Bloğunu dolduran bağlantı bir büyüğünü alır.
const SIZES = [64, 256, 1024].map((k) => k * 1024), spare = SIZES.map(() => []); // spare: yeniden kullanılacak boş bloklar
const lend = (step) => spare[step].pop() || Buffer.allocUnsafeSlow(SIZES[step]);
const giveBack = (b) => { const s = spare[SIZES.indexOf(b.length)]; if (s.length < 32) s.push(b); };
let active = 0; // süren indirme sayısı
const TICK = 50; // ms: yavaş hatta blok dolmasa da bir iki turda yazılır; takılan bağlantıya da bu aralıkla bakılır
const REFUSED = [403, 429, 503, 509], NO_RANGE = new Set([400, 403, 405, 406, 412, 416, 417, 500, 501]);
const PROOF = 64 * 1024; // yeni bağlantıdaki dosyanın aynı olup olmadığı bu kadar baytla sınanır
const PAGE_START = /^\s*(<!--|<\?xml|<!doctype|<(html|head|body|script|meta|title|style|div|p|center|h1)\b)/i;
const TEXT_EXTS = new Set(['txt', 'csv', 'md', 'srt', 'ass', 'rtf']);
const copy = (segs) => segs.map((g) => ({ ...g }));
/** Dosya yerine hata yazısı mı geldi? Süresi dolan bağlantı 200 ile web sayfası, JSON, XML ya da düz yazı verebilir. */
const apology = (it, head) => !head.partial && head.status < 400 && head.type !== it.type && (isPage(head.type) || (!head.attachment && /^(text\/(plain|xml)|application\/(problem\+)?(json|xml))$/.test(head.type))) && !isPage(it.type);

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
    this.running = 0;
    this.fh = null;
    this.error = null;
    this.badMirrors = new Set();
    this.turn = 0;
    this.lastData = 0; this.looks = 0;
    this.peak = 0; // sunucunun aynı anda kabul ettiği en çok bağlantı
    this.cap = Infinity; // sunucu bağlantı reddettiyse geçerli üst sınır
    this.capAt = 0; this.capWait = 3000; this.capFails = 0; this.capStep = 0;
    this.limit = 0; // sitenin kanıtlanan bağlantı sınırı (bkz. refuse)
    this.safe = null; // diske indiği kesin olan ilerleme
    this.torn = null; // yazılanlar diske ulaşmadı: disk çekilmiş, ağ sürücüsü kopmuş
    this.doubt = false; this.sure = false; // sunucudaki dosyanın aynı olduğu kuşkulu / içeriğine bakıldı, etiketi tutmasa da aynı
    this.via = null; // yönlendirme sonrası adres ve orada geçerli çerez
    this.ttfb = 0; // ms: sunucunun yanıta başlama süresi
    this.pace = 0; // bayt/sn: işini bitiren bağlantıların olağan hızı
    this.turns = new WeakMap(); // parça kaç kez el değiştirdi
    this.denied = new WeakMap(); // parça üst üste kaç kez reddedildi
  }

  stop() { this.abort.abort(); for (const w of this.workers) w.kill(); }

  get remaining() { return this.item.segments.reduce((n, g) => n + Math.max(0, g.e - g.p + 1), 0); }
  get live() { let n = 0; for (const w of this.workers) if (w.open) n++; return n; }
  /** Bir süredir hiçbir bağlantıdan veri gelmiyor mu? */
  get dry() { return steady() - this.lastData > 1000; }

  async run() {
    const it = this.item;
    const watchdog = setInterval(() => this.watch(), 1000), ticker = setInterval(() => { for (const w of this.workers) if (w.fill && ++w.age > 1) w.poke(); }, TICK);
    active++;
    try {
      if (it.segments && it.segments.length && it.size > 0 && it.partPath && it.resumable) {
        if ((await partSize(it.partPath)) !== it.size) this.reset();
        else { this.safe ||= { segments: copy(it.segments), downloaded: it.downloaded }; this.doubt = !it.etag && !it.lastModified; }
      } else if (it.partPath && it.size > 0 && it.downloaded === it.size && (await partSize(it.partPath)) === it.size) return; // parçasız inen dosya tamam, yalnızca yerine konamamış
      else this.reset();

      await this.first();
      if (this.abort.signal.aborted) throw new LuError('aborted');
      if (this.error) throw this.error;
      if (this.torn) throw new LuError('unplugged', this.torn.message, { fatal: true });
      if (it.size > 0 && it.segments.length && this.remaining > 0) throw new LuError('incomplete');
    } finally {
      clearInterval(watchdog); clearInterval(ticker); clearInterval(this.tuner);
      if (!--active) for (const s of spare) s.length = 0;
      // Sınır öğrenildiyse sonraki indirme baştan ona göre açılır.
      const old = this.known && this.known.cap ? this.known.n : 0;
      if (this.limit && this.limit >= this.peak) this.ctx.learn(it, this.limit, true); else if (old && (this.cap === Infinity || this.peak > old)) this.ctx.learn(it, 0);
      this.stopWorkersQuietly();
      const fh = this.fh; this.fh = null;
      await this.marking;
      if (fh) {
        if (!this.torn && it.segments.length && this.remaining > 0) await this.settle(fh); // yarım kalan indirme sonra buradan sürecek
        if (this.torn) { const s = this.safe || { segments: [], downloaded: 0 }; it.segments = copy(s.segments); it.downloaded = s.downloaded; }
        await fh.close().catch(() => {});
      }
    }
  }

  stopWorkersQuietly() { for (const w of this.workers) { w.kill(); w.ac.abort(); } }

  /** Takılan bağlantıyı koparır; bağlantı kaldığı yerden yeniden kurulur. */
  watch() {
    const now = steady(), pooled = !!this.finish, others = now - this.lastData < 1500 || this.running < this.maxWorkers;
    if (this.fh && !(this.looks = (this.looks + 1) % 5)) partSize(this.item.partPath).then((n) => { if (n < 0) for (const w of this.workers) w.kill(new LuError('disk', 'yarım dosya silinmiş', { fatal: true })); }, () => {}); // silinen dosyaya boşuna indirilmesin
    if (pooled && this.live) this.drop(SILENT_MS);
    for (const w of this.workers) {
      if (!w.waitingSince) continue;
      const idle = now - w.waitingSince, limit = !pooled ? STALL_PLAIN : w.got && others ? STALL_FAST : STALL_MS;
      if (idle > limit) w.kill(new LuError('timeout'));
    }
    if (pooled && this.dry) for (const w of this.workers) if (w.resting && w.seg && !w.told && now - w.restAt > PROBE_MS) { w.wake(); break; }
    if (pooled && this.running < this.maxWorkers) this.fill(0, true); // boşta yer varsa yanıtsız kalanların parçasını al
  }

  /** Bağlantı isteği bu kadardır yanıtsız mı? Genelde geç yanıt veren sunucuya daha çok süre tanınır. */
  silent(w, ms) { return !w.open && !w.resting && w.since && steady() - w.since > Math.max(ms, this.ttfb * 4); }
  /** Bu kadardır yanıt vermeyen bağlantılardan vazgeçer; parçaları başkalarına kalır. */
  drop(ms) { for (const w of this.workers) if (this.silent(w, ms)) { w.seg = null; w.since = 0; this.refuse(w); w.ac.abort(); } }

  /** O ana kadar inenleri diske işler: elektrik kesilse bile "inmiş" sayılan bölüm gerçekten yerinde olur. */
  async checkpoint() { const s = this.written(); if (s && (await this.settle(this.fh))) this.safe = s; }
  /** Yazılanlar diske ulaşmadıysa iş durur, ilerleme kesin bilinen yere döner; yoksa disk geri takılınca eksik dosya tamam sanılırdı. */
  async settle(fh) {
    try { await fh.datasync(); return true; }
    catch (e) { if (await lost(e, this.item.partPath)) { this.torn = e; for (const w of this.workers) w.kill(new LuError('unplugged', e.message, { fatal: true })); } return false; }
  }
  /** Bilgisayar kapanırken: beklemeye vakit yok. */
  checkpointNow() { const s = this.written(); if (s) { fs.fdatasyncSync(this.fh.fd); this.safe = s; } }
  written() { return this.fh && this.item.segments.length ? { segments: copy(this.item.segments), downloaded: this.item.downloaded } : null; }

  reset() {
    const it = this.item;
    it.segments = []; it.downloaded = 0; it.size = -1;
    it.etag = null; it.lastModified = null; it.resumable = null;
    this.safe = null;
  }

  opts(extra) {
    return { ...this.ctx.httpOptions(this.item), signal: this.abort.signal, ...extra };
  }

  /** Dosyanın değişmediğini sunucuya denetletecek başlık değeri. */
  get validator() {
    const it = this.item;
    if (this.loose) return null; // sunucu bu denetimi yanlış yorumluyor
    return it.etag && !it.etag.startsWith('W/') ? it.etag : it.lastModified;
  }

  /** Sunucu aralık isteğini yok sayıp aynı dosyayı baştan mı gönderiyor? */
  sameFile(head) {
    const it = this.item;
    if (head.status !== 200 || head.encoded || head.size !== it.size) return false;
    if (it.lastModified && head.lastModified) return it.lastModified === head.lastModified;
    return it.etag && head.etag ? it.etag === head.etag : true;
  }

  /** Yanıtın etiketi ya da tarihi bildiğimizle tutuyor mu? null: karşılaştıracak bir şey yok. */
  like(head) {
    const it = this.item, tags = it.etag && head.etag;
    if (tags && it.etag === head.etag) return true;
    return it.lastModified && head.lastModified ? it.lastModified === head.lastModified : tags ? false : null;
  }

  /** Dosya sunucuda değişmiş: eski parçalarla karıştırma, baştan başla. */
  async afresh() { if (this.fh) { await this.fh.close(); this.fh = null; } this.reset(); }

  /** Dosya beklenirken giriş ya da hata sayfası gelmişse kaydetme. */
  async refusePage(res, head) {
    const it = this.item, json = head.type === 'application/json';
    if (!(isPage(head.type) || json) || head.attachment) return;
    const wanted = [it.name, new URL(it.url).pathname].map(extOf).find((e) => FILE_EXTS.has(e));
    const video = it.orVideo && !json && !wanted; // telefondan gönderilen sayfa: istenen, içindeki videodur
    if (!video && (!wanted || (json && TEXT_EXTS.has(wanted)))) return;
    // Türü yanlış bildirilen gerçek dosyayı elememek için içeriğin başına bak.
    if (!head.encoded && !(json ? /^\s*[{[]/ : PAGE_START).test((await peek(res)).toString('latin1').replace(/^\u00ef\u00bb\u00bf/, ''))) return;
    res.destroy();
    throw new LuError(video ? 'page' : 'webpage', null, { fatal: true });
  }

  /** "Baştan sona" isteğine dosyanın bütünüyle (200) yanıt veren sunucu, bir bölümü istenince yalnızca onu veriyor mu? */
  async splits(head) {
    const c = await compare(this.item, this.item.url, this.opts({ timeout: Math.max(1500, this.ttfb * 4) })).catch(() => null);
    return !!c && !c.flat && c.size === head.size;
  }

  /** İlk bağlantıyı kurar; dosya bilgisini bu yanıttan öğrenir. */
  async first() {
    const it = this.item;
    let attempt = 0, debt = 0, best = it.downloaded; // debt: dinlenmenin kalanı (yoklama tutmazsa sürer); best: varılan en ileri yer, parçasız indirme her denemede sıfırdan başlar
    for (;;) {
      const resuming = it.segments.length > 0;
      const seg = resuming ? it.segments.find((g) => g.p <= g.e) : null;
      if (resuming && !seg) return markWeb(it.partPath); // hepsi inmiş, yalnızca adını almamış
      let res = null;
      try {
        const o = this.opts({ timeout: 90000 }); // dosyayı o an hazırlayan sunucular geç yanıt verir
        if (it.renewed || this.doubt) {
          const { differ } = seg ? await compare(it, it.url, o) : {};
          // Bağlantısı değiştirilmiş: başka bir dosyaysa inen kısım silinmez, üstüne de yazılmaz.
          if (differ && it.renewed) throw new LuError('differs', null, { fatal: true });
          delete it.renewed; this.doubt = false; this.sure = true;
          if (differ) { await this.afresh(); continue; }
        }
        o.headers = { ...o.headers, Range: `bytes=${seg ? seg.p : 0}-${seg ? seg.e : ''}` };
        if (seg && this.validator) o.headers['If-Range'] = this.validator;
        const asked = steady(); let url, cookie; ({ res, url, cookie } = await request(it.url, o));
        this.ttfb ||= steady() - asked;
        if (!seg && (NO_RANGE.has(res.statusCode) || (res.statusCode === 206 && !/^bytes .+\/\d+$/i.test(res.headers['content-range'] || '')))) {
          // Boş dosya ya da Range başlığını reddeden sunucu: eski güvenlik duvarları "bytes=0-" ile başlayan isteği 403 ile çevirir. Bütün boyu bildirmeyen 206 ise dosyanın yalnızca başı olabilir.
          res.destroy();
          ({ res, url, cookie } = await request(it.url, this.opts({ timeout: 90000 })));
        }
        this.via = url !== it.url ? { url, cookie } : null;
        if (refusal(res) && !(res.statusCode === 416 && seg)) { res.destroy(); throw httpError(res); }
        const head = parseHead(res, url, it.url);
        const all = seg && !seg.p && seg.e === it.size - 1 && this.sameFile(head); // bütünü istendi, bütünü geldi
        let skip = 0;
        if (seg && !all && !(head.partial && head.size === it.size && head.rangeStart === seg.p)) {
          if (this.sameFile(head)) {
            if (this.validator) { this.loose = true; res.destroy(); continue; } // denetim başlığı olmadan bir daha sor
            skip = seg.p; this.flat = true;
          }
          else if (apology(it, head)) { res.destroy(); throw new LuError('webpage', null, { fatal: true }); }
          else { res.destroy(); await this.afresh(); continue; }
        } else if (seg && !all && !this.sure && !this.like(head)) { this.doubt = true; res.destroy(); continue; } // If-Range'i yok sayan sunucu değişmiş dosyayı da 206 ile verir: içeriğe bak
        if (!seg) {
          await this.refusePage(res, head);
          if (this.fh) { await this.fh.close(); this.fh = null; } // yarım kalan önceki deneme
          const resumable = head.resumable || (!attempt && head.ranges && await this.splits(head));
          Object.assign(it, { size: head.size, resumable, etag: head.etag, lastModified: head.lastModified, type: head.type });
          it.finalUrl = url;
          await this.ctx.onMeta(it, head);
        } else it.finalUrl = url;
        if (!this.fh) {
          this.fh = await fs.promises.open(it.partPath, seg ? 'r+' : 'w+');
          await markWeb(it.partPath); // sonda yapılsa Windows diske yazmakla meşgulken yarım saniye beklerdi; ad değişince de kalır
          if (it.resumable) await this.prepare(!seg);
        }
        if (!it.resumable) { await this.plain(res, head); return; }
        if (!seg) it.segments = [{ s: 0, e: it.size - 1, p: 0 }];
        await this.pool(seg || it.segments[0], res, skip, Math.min(head.rangeEnd, it.size - 1));
        return;
      } catch (e) {
        if (res) res.destroy(); // dosya açılamadıysa istek sunucuda açık kalmasın
        if (this.abort.signal.aborted) throw new LuError('aborted');
        const err = normalize(e);
        if (it.downloaded > best) { best = it.downloaded; attempt = debt = 0; }
        const soft = (resuming || it.behind) && ['http', 'webpage'].includes(err.code) && attempt < 2; // duraklatıp hemen sürdürünce ya da aynı sitedeki indirme yeni bitince sunucu eski bağlantıları henüz sayıyor olabilir
        if ((err.fatal && !soft) || (!debt && ++attempt > (err.code === 'badreply' ? 2 : this.ctx.retries))) throw err;
        const wait = debt || backoff(attempt, err), part = err.retryAfter ? wait : Math.min(wait, PROBE_MS);
        debt = wait - part;
        await sleep(part, this.abort.signal);
      }
    }
  }

  /** Dosyaya yer ayırır; büyük dosyada uzak konuma yazmanın beklememesini sağlar (bkz. sparse). */
  async prepare(fresh) {
    const { size, partPath } = this.item;
    if (fresh) try { await this.fh.truncate(size); } catch (e) { throw onDisk(e); }
    this.block = 0;
    if (!sparse.on || size < sparse.min) return;
    const known = sparse.known(partPath);
    if (known === false) { this.block = sparse.block; return; }
    const m = (this.marking = sparse.mark(partPath).then((ok) => { this.marking = null; if (!ok) this.block = sparse.block; }));
    if (!known) await m; // disk ilk kez deneniyor: parçaların nasıl dağıtılacağı buna bağlı
  }

  /** Parça desteklemeyen sunucu: tek akış. */
  async plain(res, head) {
    const it = this.item;
    it.segments = [];
    it.downloaded = 0;
    await this.fh.truncate(0);
    let stream = res;
    if (head.encoded) {
      stream = decompress(res, head.decode);
      res.once('close', () => { if (!res.complete) stream.destroy(new LuError('incomplete')); });
    }
    const w = this.makeWorker({ s: 0, e: Infinity, p: 0 }, res);
    try { w.open = true; await this.read(w, stream); } catch (e) { throw w.killError || e; } finally { this.workers.delete(w); res.destroy(); }
    if (!res.complete || (it.size >= 0 && !head.encoded && it.downloaded !== it.size)) throw new LuError('incomplete');
    it.size = it.downloaded;
  }

  makeWorker(seg, res) {
    const ac = new AbortController();
    const w = {
      seg, res, ac, signal: AbortSignal.any([this.abort.signal, ac.signal]), since: 0, lost: false,
      waitingSince: 0, killError: null, open: false, got: 0, end: seg.e, skip: 0, // got: bu yanıttan işe yarayan bayt; end: yanıtın getireceği son bayt; skip: başından atılacak
      resting: false, restAt: 0, told: false, debt: 0, wake() {}, // dinleniyor, ne zamandır, süreyi sunucu mu söyledi, erken uyandırıldıysa kalanı
      buf: null, step: 0, fill: 0, held: 0, age: 0, poke() {}, // blok, boyu, dolu bölümü, alınıp henüz yazılmayan bayt, kaç turdur bekliyor
      sum: 0, seen: 0, v: 0, slow: false, // gelen bayt, son bakışta gelen, o anki hız (bayt/sn), işi elinden alındı
      kill(err) { this.killError = err || null; if (this.res) this.res.destroy(err); },
    };
    this.workers.add(w);
    return w;
  }

  async throttle(n) {
    for (const l of this.ctx.limiters) if (l.rate) await l.take(n, this.abort.signal);
  }

  /** Bağlantı havuzu: ilk yanıtı kullanır, kalanları parça bölerek açar. */
  pool(seg, res, skip, end) {
    this.maxWorkers = this.wanted();
    const known = (this.known = this.ctx.learned(this.item));
    if (known && known.cap && known.n < this.maxWorkers) { this.cap = known.n; this.capAt = steady(); if (Date.now() - known.at > 6e5) this.capWait = 800; }
    this.running = 0;
    return new Promise((resolve) => {
      this.finish = resolve;
      this.launch(seg, res, skip, end);
      this.tuner = setInterval(() => { this.tune(); this.assist(); }, TICK);
    });
  }

  /** İstenen bağlantı sayısı: elle verilen ya da otomatik bulunan. */
  wanted() {
    const auto = this.ctx.auto && this.ctx.auto(this.item);
    if (!auto) { this.probe = null; return Math.max(1, this.ctx.connections(this.item)); }
    if (!this.probe) {
      const known = this.ctx.learned(this.item);
      this.probe = { n: known && !known.cap ? known.n : AUTO_START, prev: 0, base: 0, done: !!known, t: 0, from: 0 };
    }
    return this.probe.n;
  }

  /**
   * En hızlı bağlantı sayısını arar: hızı ölçer, bağlantıyı artırır, yeniden ölçer.
   * Artış karşılığını veriyorsa sürer, vermiyorsa önceki sayıya döner ve sonucu site için hatırlar.
   */
  tune() {
    const p = this.probe, now = steady();
    if (this.error || this.abort.signal.aborted) return;
    // Sunucu bağlantı reddettiyse ölçüm değil, sınır belirler.
    if (this.cap < Infinity) { if (p) p.done = true; return this.regrow(now); }
    if (!p || p.done) return;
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

  /**
   * Sunucu bu bağlantıyı istemedi: kalanlarla sürdür. Az önceki artış tutmadıysa sonraki deneme daha geç.
   * Bu sayı ancak site daha çoğuna hiç izin vermediyse onun sınırı diye saklanır; vermişse ret geçicidir (yoğunluk, çok istek).
   */
  refuse(w) {
    w.lost = true;
    if (this.capStep) this.capFails++;
    this.cap = Math.max(1, [...this.workers].filter((x) => !x.lost).length);
    if (this.cap >= this.peak) this.limit = this.cap;
    this.capAt = steady(); this.capStep = 0; this.capWait = Math.min(120000, 3000 * 2 ** this.capFails);
  }
  /** Sınırı ara ara yoklar: geçici yoğunluk bitince hız geri gelir. Her başarılı artış öncekinin iki katıdır. */
  regrow(now) {
    if (this.running < this.cap || this.live < this.cap || now - this.capAt < this.capWait) return;
    if (this.capStep) this.capFails = 0;
    this.capStep = this.capStep ? this.capStep * 2 : 1;
    this.cap += this.capStep; this.capAt = now; this.capWait = 1000;
    if (this.cap >= this.wanted()) this.cap = Infinity;
    this.fill();
  }

  /**
   * Boştaki bağlantılara iş verir; bağlantı sayısı çalışırken değiştirilebilir.
   * freed: sunucuda az önce bir yer açıldı, reddedilip dinlenen bir parça hemen yeniden istenebilir. Yoksa dinlenenler sırasını bekler ki reddeden sunucu istek yağmuruna tutulmasın.
   */
  fill(rate, freed) {
    if (!this.finish || this.error || this.abort.signal.aborted) return;
    while (this.running < (this.maxWorkers = Math.min(this.cap, this.wanted()))) {
      const seg = this.nextSegment(rate, freed);
      rate = 0; freed = false; // yalnızca boşa çıkan bağlantı için geçerli
      if (!seg) break;
      this.launch(seg, null);
    }
    // Her şey indiyse, parçası alınmış ve yalnızca dinlenen bağlantı beklenmez. İnecek yer varsa onun yeri boşalınca sürer.
    if (!this.running || (!this.remaining && ![...this.workers].some((w) => w.seg))) this.end();
  }
  /** Bağlantı sayısı ayardan değişti: fazlası inenlerini yazıp kapanır, kalan parçaları ötekiler alır. */
  resize() {
    let extra = this.finish && !this.error && !this.abort.signal.aborted ? this.running - this.wanted() : 0;
    for (const w of [...this.workers].reverse()) {
      if (extra-- <= 0) break;
      const g = w.seg, at = g ? g.p + w.held : 0, segs = this.item.segments;
      if (!g || !w.open || at === g.s) { this.release(w); continue; } // daha bir şey almamış
      if (at <= g.e) { segs.splice(segs.indexOf(g) + 1, 0, { s: at, e: g.e, p: at }); g.e = at - 1; }
      w.end = g.e; w.slow = true; w.poke();
    }
    this.fill();
  }
  /** Havuzu kapatır; bundan sonra yeni bağlantı açılmaz. */
  end() { const f = this.finish; this.finish = null; if (f) f(); }

  /** Parça alınabilir mi? Çalışan sahibi varsa hayır; yeniden denemeyi bekleyenden ya da yanıt alamayandan alınır. */
  take(g, owner, freed) {
    if (!owner) return true;
    if (this.silent(owner, STEAL_MS)) { this.drop(STEAL_MS); return true; }
    if (!owner.resting || !freed) return false;
    owner.seg = null; // yeri dinlenme bitene dek dolu sayılır: sunucu o kadar bağlantıyı az önce istemedi
    return true;
  }
  /** Aynı parçayı başkası daha çabuk aldı: isteği beklenmeden biter. */
  release(w) { w.seg = null; w.since = 0; w.lost = true; w.ac.abort(); }
  owners() { return new Map([...this.workers].filter((w) => w.seg).map((w) => [w.seg, w])); }

  /**
   * Sıradaki parça: önce sahipsiz olan, yoksa bitmesi en uzun sürecek olan bölünür.
   * Bölme noktası iki bağlantının ölçülen hızına göre seçilir ki ikisi birlikte bitsin;
   * böylece sonda tek bir yavaş bağlantı beklenmez. rate: işi alacak bağlantının hızı.
   */
  nextSegment(rate, freed) {
    const it = this.item, busy = this.owners();
    const known = [...this.workers].map(rateOf).filter(Boolean);
    const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : this.pace;
    const gain = this.ttfb ? Math.min(MIN_GAIN, Math.max(0.06, (this.ttfb * 2) / 1000)) : MIN_GAIN; // yeni isteğin yanıtı da beklenecek
    let best = null, bestTime = 0, bestRate = 1;
    for (const g of it.segments) {
      const w = busy.get(g), left = g.e - g.p + 1 - (w ? w.held : 0);
      if (left <= 0) continue;
      if (this.take(g, w, freed)) return this.near(g);
      if (left < MIN_SPLIT * 2) continue;
      const v = rateOf(w) || avg || 1, time = left / v;
      if (time > bestTime && (!avg || time > gain)) { best = g; bestTime = time; bestRate = v; }
    }
    if (!best) return this.rescue(busy);
    const at = best.p + (busy.has(best) ? busy.get(best).held : 0), left = best.e - at + 1, mine = rate || avg || bestRate; // at: sıradaki alınacak bayt
    const share = Math.min(0.95, Math.max(0.05, mine / (mine + bestRate)));
    const give = Math.min(left - MIN_SPLIT, Math.max(MIN_SPLIT, Math.floor(left * share)));
    const mid = this.block ? Math.min(best.e - give + 1, at + this.block) : best.e - give + 1;
    const fresh = { s: mid, e: best.e, p: mid };
    best.e = mid - 1;
    it.segments.splice(it.segments.indexOf(best) + 1, 0, fresh);
    this.compact(busy, fresh);
    return this.near(fresh);
  }
  /**
   * Bölünecek parça kalmadı ama yanıtsız, susan ya da ötekilerden çok yavaş bir bağlantı var: boştaki bağlantı onun kalanını devralır.
   * Yoksa bütün indirme, son birkaç yüz KB'ı getiren tek bağlantıyı bekler. Her el değiştirmede sabır ikiye katlanır.
   * Yanıtsız istek ise bırakılmaz, aynı parça bir kez daha istenir; tanınan süre yeni bağlantının dört gidiş dönüşlük kurulumuna yeter.
   */
  rescue(busy) {
    if (this.ctx.limiters.some((l) => l.rate)) return null;
    const now = steady(); let worst = 0, g = null;
    for (const [x, w] of busy) {
      const left = x.e - x.p - w.held + 1, calm = 2 ** (this.turns.get(x) || 0), min = Math.max(RESCUE_MS, this.ttfb * 3), v = rateOf(w);
      if (w.since && now - w.since > calm * Math.max(RETRY_MS, this.ttfb * 4)) { worst = Infinity; g = x; }
      if (!w.open || !w.waitingSince || left <= 0) continue;
      const quiet = now - w.waitingSince > calm * Math.min(Math.max(min, v ? 65536e3 / v : 0), Math.max(min, 1500, this.pace ? 32768e3 / this.pace : 0));
      const time = quiet ? Infinity : this.pace && w.t0 && now - w.t0 > this.span ? left / Math.max(w.v, 1) : 0;
      if (time > worst && (quiet || time > calm * (0.25 + 2 * (this.ttfb / 1000 + left / this.pace)))) { worst = time; g = x; }
    }
    if (!g) return null;
    const w = busy.get(g), at = g.p + w.held, fresh = { s: at, e: g.e, p: at }, segs = this.item.segments;
    if (!w.open) { this.turns.set(g, (this.turns.get(g) || 0) + 1); return g; } // yanıtsız istek bırakılmaz, ikisi yarışır
    segs.splice(segs.indexOf(g) + (at > g.s), at > g.s ? 0 : 1, fresh); // hiç veri gelmediyse yerine geçer
    this.turns.set(fresh, (this.turns.get(g) || 0) + 1);
    g.e = at - 1; w.slow = true; w.poke();
    return fresh;
  }
  /** Hızın ölçüldüğü süre (ms): yavaş hatta veri seyrek gelir, daha uzun bakılır. */
  get span() { return Math.min(4000, Math.max(500, this.pace ? 65536e3 / this.pace : 0)); }
  /** Her turda bağlantıların o anki hızını günceller; boşta yer varsa takılanlara bakar. */
  assist() {
    const k = TICK / this.span; for (const w of this.workers) { w.v += ((w.sum - w.seen) * (1000 / TICK) - w.v) * k; w.seen = w.sum; }
    if (!this.finish || this.error || this.abort.signal.aborted || !this.running) return;
    for (let g; this.running < this.maxWorkers && (g = this.rescue(this.owners()));) this.launch(g, null);
  }
  /** Seyrek dosya tanımayan diskte dosya baştan sona sırayla dolar: parçanın yalnızca yakın bölümü verilir, kalanı sırasını bekler. */
  near(g) {
    if (this.block && g.e - g.p + 1 > this.block * 1.5) {
      const segs = this.item.segments, at = g.p + this.block;
      segs.splice(segs.indexOf(g) + 1, 0, { s: at, e: g.e, p: at }); g.e = at - 1;
    }
    return g;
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

  /** Parçası biten bağlantının süren yanıtıyla alabileceği parça: ilerideki ilk bitmemiş parça, sahipsizse ya da sahibi bekliyorsa. */
  ahead(w, busy = this.owners()) {
    const at = w.seg.e + 1, g = this.item.segments.find((x) => x.s >= at && x.p <= x.e), o = busy.get(g);
    return g && g.p <= w.end && (this.flat || g.p - at <= MAX_GAP) && (!o || o.resting || this.silent(o, STEAL_MS)) ? g : null;
  }
  follow(w) {
    const at = w.seg.e + 1, busy = this.owners(), g = this.ahead(w, busy);
    if (!g || !this.take(g, busy.get(g), true)) return null;
    w.seg = g; w.skip = g.p - at;
    return g;
  }

  launch(seg, res, skip = 0, end = seg.e) {
    const w = this.makeWorker(seg, res);
    w.skip = skip; w.end = end;
    this.running++;
    this.work(w).catch((e) => {
      if (this.abort.signal.aborted) return;
      const err = normalize(e);
      // Başka bağlantılar çalışıyorsa sunucunun sınırına uy, indirmeyi düşürme.
      if (this.running > 1 && !['disk', 'space', 'unplugged'].includes(err.code)) return this.refuse(w);
      this.error = err;
      this.stopWorkersQuietly();
    }).finally(() => {
      this.workers.delete(w);
      this.running--;
      if (this.abort.signal.aborted || this.error) { if (this.running === 0) this.end(); }
      else {
        const rate = w.slow ? 0 : rateOf(w), v = rate || (!w.slow && w.t0 ? (w.sum / (steady() - w.t0 + 50)) * 1000 : 0);
        if (v) this.pace = this.pace ? this.pace * 0.7 + v * 0.3 : v;
        this.fill(rate, w.sum > 0 && !w.lost);
      }
    });
  }

  /** Bağlantıları asıl adres ve aynalar arasında sırayla dağıtır (null = asıl adres). */
  pickMirror() {
    const list = [null, ...(this.item.mirrors || []).filter((m) => !this.badMirrors.has(m))];
    return list[++this.turn % list.length];
  }

  /** Parçanın kalanını ister; yanıt birebir tutuyorsa bağlantıya verir. */
  async connect(w, attempt) {
    // Şimdiye dek hızlı yanıt veren sunucunun susması yarım dakika beklenmez.
    const it = this.item, seg = w.seg, from = seg.p, use = (res, h) => { w.res = res; w.end = Math.min(h.rangeEnd, it.size - 1); }, o = this.opts({ signal: w.signal, timeout: Math.min(30000, Math.max(SILENT_MS, this.ttfb * 8)) });
    o.headers = { ...o.headers, Range: `bytes=${seg.p}-${seg.e}` };
    w.got = 0; w.skip = 0;
    const { Cookie, Authorization, ...clean } = o.headers;
    const fits = (h) => h.partial && !h.encoded && h.rangeStart === from && (h.size === it.size || h.size === -1);
    for (let m; (m = this.pickMirror());) {
      // Ayna sunucu: çerez/kimlik gönderilmez, boyut birebir tutmalı.
      const got = await request(m, { ...o, headers: clean, auth: null }).catch(() => null);
      if (w.signal.aborted) throw new LuError('aborted');
      const h = got && parseHead(got.res, m); if (h && fits(h)) return use(got.res, h);
      if (got) got.res.destroy();
      this.badMirrors.add(m);
    }
    if (this.validator) o.headers['If-Range'] = this.validator;
    let got = null;
    // Yönlendirilmiş adresi doğrudan kullan. Süresi dolmuşsa asıl adresten yenisi alınır.
    const via = this.via;
    if (attempt === 0 && via) {
      got = await request(via.url, { ...o, cookie: via.cookie, headers: { ...clean, 'If-Range': o.headers['If-Range'] } });
      if (got.res.statusCode !== 206 && ![429, 503, 509].includes(got.res.statusCode)) { got.res.destroy(); got = null; if (this.via === via) this.via = null; }
    }
    if (!got) got = { ...(await request(it.url, o)), fresh: true };
    const { res, url, cookie } = got;
    if (refusal(res)) { res.destroy(); throw httpError(res); }
    const head = parseHead(res, url, it.url);
    if (fits(head)) {
      if (!this.sure && it.downloaded && this.like(head) === false) {
        res.destroy(); if ((await compare(it, it.url, this.opts({ signal: w.signal }))).differ) throw new LuError('changed', null, { fatal: true });
        this.sure = true; return this.connect(w, attempt);
      }
      it.finalUrl = url; use(res, head);
      if (got.fresh) this.via = url !== it.url ? { url, cookie } : null;
      return;
    }
    if (this.sameFile(head)) {
      // Aynı dosyayı farklı etiketle sunan yedek sunucular: etiket yerine tarihle denetle.
      if (it.etag && head.etag !== it.etag) { it.etag = null; res.destroy(); return this.connect(w, attempt); }
      if (this.validator) { this.loose = true; res.destroy(); return this.connect(w, attempt); }
      if (this.running === 1) { this.flat = true; w.skip = from; w.end = it.size - 1; w.res = res; return; }
      res.destroy(); throw new LuError('norange', null, { refused: true });
    }
    res.destroy();
    // Fazla bağlantıya hata yerine web sayfasıyla yanıt veren siteler de var.
    const page = apology(it, head);
    throw new LuError(page ? 'webpage' : 'changed', null, { fatal: true, refused: page });
  }

  async work(w) {
    const it = this.item;
    let attempt = 0;
    await null; // aynı anda açılanlar bölüşmeyi bitirsin: istenen aralık parçayla aynı olursa bağlantı sonra da kullanılır
    while (w.seg && w.seg.p <= w.seg.e) {
      try {
        if (!w.res) {
          w.since = steady();
          await this.connect(w, attempt);
          this.ttfb = Math.max(this.ttfb * 0.8, steady() - w.since); w.since = 0;
          if (!w.seg) { w.res.destroy(); return; } // bu arada parçası başkasına verilmiş
          for (const x of this.workers) if (x !== w && x.seg === w.seg) this.release(x); // aynı parçayı isteyenlerden ilk yanıt alan kazanır
          w.debt = 0; if (this.dry) for (const x of this.workers) if (x.resting && !x.told) x.wake(); // internet ya da sunucu geri geldi
        }
        w.open = w.met = true; this.peak = Math.max(this.peak, this.live);
        // İlk bağlantı veri akıtmaya başlayınca diğerlerini aç.
        if (this.running < this.maxWorkers) setImmediate(() => this.fill());
        await this.read(w);
        w.waitingSince = 0; w.open = false; w.res = null;
        if (w.seg.p <= w.seg.e) {
          if (w.got < MIN_SPLIT) throw new LuError('incomplete');
          attempt = 0; this.denied.delete(w.seg); // her isteğe sınırlı bayt veren sunucu: kalanı dinlenmeden istenir
        }
      } catch (e) {
        w.waitingSince = 0; w.open = false; w.since = 0;
        if (w.res) { w.res.destroy(); w.res = null; }
        if (this.abort.signal.aborted) throw new LuError('aborted');
        if (this.error || w.lost) return;
        const err = normalize(w.killError || e);
        w.killError = null;
        if (w.got) { attempt = 0; this.denied.delete(w.seg); w.got = 0; }
        if (!w.debt) attempt++;
        let wait = w.debt || backoff(attempt, err);
        if (this.running > 1 && (err.refused || (err.code === 'http' && REFUSED.includes(err.status)))) {
          // Sunucu ek bağlantı istemiyor. Az önce bu kadarına izin vermişse kapanan bağlantıyı henüz saymış olabilir: kısa bir süre sonra yine dene.
          const n = (this.denied.get(w.seg) || 0) + 1; this.denied.set(w.seg, n);
          if (err.refused || this.running > this.peak || n > 3) throw err;
          wait = err.retryAfter || 200 * n;
        } else {
          if (err.fatal && !((err.code === 'http' || err.refused) && attempt < 3)) throw err; // sunucu kapanan bağlantıları henüz sayıyor olabilir
          // Hiç kurulamayan ek bağlantı: başkaları akarken ısrar etme, sunucu sınır koymuş olabilir.
          if (attempt > this.ctx.retries || (attempt > (w.met ? 2 : 1) && this.running > 1 && this.live)) throw err;
        }
        // Beklerken parça boş durmasın: isteyen çalışan bağlantı alabilir.
        w.resting = true; w.restAt = steady(); w.told = !!err.retryAfter;
        w.debt = await rest(w, wait);
        w.resting = false;
        if (this.abort.signal.aborted) throw new LuError('aborted');
        if (this.error) return;
      }
    }
  }

  /**
   * Yanıtı parçaya yazar; parça biterse ve yanıt sürüyorsa sahipsiz sonraki parçayla devam eder.
   * Okuma yazmayı beklemez: gelenler blokta birikir, dolan blok yazılırken yenisi dolar.
   */
  async read(w, stream = w.res) {
    const it = this.item;
    let rest = null, gate = null, wake = null, late = false, cut = false, ended = stream.readableEnded, error = stream.errored || (stream.destroyed && !ended ? new LuError('network') : null);
    const poke = (w.poke = () => { if (wake) { wake(); wake = null; } }), full = () => w.buf && w.fill === w.buf.length;
    /** Veriyi bloğa koyar; sığmayan bölüm için akışı durdurur. */
    const take = (c) => {
      if ((rest = this.feed(w, c))) { if (!stream.isPaused()) stream.pause(); w.waitingSince = 0; }
      else if (stream.isPaused()) { w.waitingSince = steady(); stream.resume(); }
      if (rest || full() || w.seg.p + w.held > w.seg.e) poke();
    };
    stream.on('data', (c) => {
      w.waitingSince = this.lastData = steady();
      if (!this.ctx.limiters.some((l) => l.rate)) return take(c);
      stream.pause(); w.waitingSince = 0; rest = c;
      gate = this.throttle(c.length).catch((e) => { error ||= e; }).then(() => { gate = null; poke(); });
    }).on('end', () => { ended = true; poke(); }).on('error', (e) => { error ||= e; poke(); }).on('close', () => { if (!ended) error ||= new LuError('network'); poke(); });
    w.waitingSince = steady();
    try {
      for (;;) {
        const g = w.seg, whole = g.p + w.held > g.e; // whole: parçanın tamamı alındı
        if (whole && !cut && !ended && w.end > g.e && !this.ahead(w)) { cut = true; stream.destroy(); } // gerisi işe yaramaz: son blok diske yazılırken boşuna inmesin
        if (w.fill && (full() || w.age > 1 || whole || ended || error)) {
          const b = w.buf, n = w.fill;
          if (full()) w.step = Math.min(w.step + 1, SIZES.length - 1); else if (n < b.length / 4 && w.step) w.step--;
          w.buf = null; w.fill = w.age = 0;
          if (rest && !gate && !whole) take(rest);
          try {
            if (this.marking && g.s) await this.marking;
            await writeAll(this.fh, b, Math.min(n, g.e - g.p + 1), g.p);
          } finally { giveBack(b); }
          const k = Math.min(n, g.e - g.p + 1); // yazarken bölünmüşse fazlası sonraki parçanındır
          g.p += k; w.held -= n; it.downloaded += k; this.ctx.onBytes(it, k);
        } else if (whole && (cut || error || late || (ended && !rest))) return;
        else if (whole && w.end > g.e) { if (!this.follow(w)) return; }
        else if (whole && rest && !gate) return; // istenenden fazlası geliyor
        else if (error) throw error;
        else if (rest && !gate) take(rest);
        else if (ended && !rest) return; // akış, son bölümü hız sınırında beklerken de bitebilir
        else {
          // Yanıt tam bu parçada bitiyorsa bitişi beklenir ki bağlantı yeniden kullanılsın; bittiğini bildirmeyen sunucu uzun beklenmez.
          const t = whole && setTimeout(() => { late = true; poke(); }, 300);
          await new Promise((r) => { wake = r; }); clearTimeout(t);
        }
      }
    } finally {
      if (w.buf) giveBack(w.buf);
      w.buf = null; w.fill = w.held = w.age = 0; w.poke = () => {};
      if (!ended) stream.destroy();
    }
  }

  /** Veriyi bağlantının bloğuna koyar; bloğa ya da parçaya sığmayan bölümü döndürür. */
  feed(w, c) {
    if (w.skip) { const n = Math.min(w.skip, c.length); w.skip -= n; c = c.subarray(n); }
    while (c.length) {
      const n = Math.min(c.length, SIZES[w.step] - w.fill, w.seg.e - w.seg.p - w.held + 1);
      if (n <= 0) return c;
      w.buf ||= lend(w.step);
      c.copy(w.buf, w.fill, 0, n); w.fill += n; w.held += n; w.got += n; w.sum += n; measure(w, n);
      c = c.subarray(n);
    }
    return null;
  }
}

/** Yarım dosyadan bir örnek okur: en çok inen parçaların sonu. Hep aynı bayttan oluşan yer (boş alan) bir şey kanıtlamaz, sıradakine geçilir. */
async function sample(it, first) {
  const got = it.segments.filter((g) => g.p > g.s && (!first || !g.s)).sort((a, b) => b.p - b.s - (a.p - a.s)).slice(0, 8);
  const fh = got.length && it.partPath ? await fs.promises.open(it.partPath, 'r').catch(() => null) : null; if (!fh) return null;
  let out = null;
  try {
    for (const g of got) {
      const from = first ? 0 : Math.max(g.s, g.p - PROOF), data = Buffer.alloc(Math.min(PROOF, g.p - from)), { bytesRead } = await fh.read(data, 0, data.length, from);
      if (bytesRead < data.length) continue;
      out ||= { from, data }; if (new Set(data).size > 8) return { from, data };
    }
  } finally { await fh.close(); }
  return out;
}
/**
 * Adresteki dosya, yarım kalan dosyanın aynısı mı? Boyutuna ve inmiş bir bölümünün içeriğine bakar.
 * differ: '' (aynısı), 'size' ya da 'content'. flat: sunucu ortadan başlatamıyor, inen kısmı da yeniden gönderecek.
 */
async function compare(it, url, opts) {
  let s = await sample(it);
  const { res, url: at } = await request(url, { ...opts, headers: { ...opts.headers, Range: s ? `bytes=${s.from}-${s.from + s.data.length - 1}` : 'bytes=0-0' } });
  try {
    if (res.statusCode === 416) return { size: Number((/\/(\d+)/.exec(res.headers['content-range'] || '') || [0, -1])[1]), differ: 'size', flat: false };
    if (refusal(res)) throw httpError(res);
    const head = parseHead(res, at, url), out = { name: head.name, size: head.size, differ: '', flat: !head.partial };
    if (apology(it, head)) throw new LuError('webpage', null, { fatal: true });
    if (it.size > 0 && head.size !== it.size) return { ...out, differ: 'size' };
    if (out.flat) s = await sample(it, true);
    if (!s) return out;
    if (!out.flat && head.rangeStart !== s.from) return { ...out, differ: 'content' };
    const body = await readBody(res, { max: s.data.length - 1, cut: true });
    if (body.length < s.data.length) throw new LuError('incomplete');
    return { ...out, differ: body.subarray(0, s.data.length).equals(s.data) ? '' : 'content' };
  } finally { res.destroy(); }
}

/** Akışın başındaki veriyi tüketmeden okur. */
function peek(res) {
  return new Promise((resolve, reject) => {
    const end = (f, v) => { res.off('readable', on); res.off('end', on); res.off('close', on); res.off('error', no); f(v); };
    const on = () => { const c = res.read(); if (c === null && !res.readableEnded && !res.destroyed) return; if (c) res.unshift(c); end(resolve, c || Buffer.alloc(0)); };
    const no = (e) => end(reject, e);
    res.on('readable', on); res.on('end', on); res.on('close', on); res.on('error', no);
  });
}

/** Bağlantının son birkaç saniyedeki hızı (bayt/sn). */
function measure(w, n) {
  const now = steady();
  if (!w.t0) { w.t0 = now; w.n = 0; return; }
  w.n += n;
  if (now - w.t0 > 4000) { w.t0 += (now - w.t0) / 2; w.n /= 2; }
}
function rateOf(w) { const ms = w.t0 ? steady() - w.t0 : 0; return ms > 150 ? (w.n / ms) * 1000 : 0; }

async function writeAll(fh, buf, len, pos) { try { for (let off = 0; off < len; ) off += (await fh.write(buf, off, len - off, pos + off)).bytesWritten; } catch (e) { throw onDisk(e); } }
/** Dosyaya yazma hatası. Windows, çekilen disk ve kopan ağ sürücüsü için ağ hatasına benzeyen kodlar verir; internet kopmuş sanılmasın. */
function onDisk(e) { const n = normalize(e); return ['space', 'disk'].includes(n.code) ? n : new LuError('disk', n.message, { fatal: true }); }

/** Dinlenme. Parçası alınan ya da durdurulan bağlantıda hemen biter; yoklama için erken uyandırılırsa kalan süreyi döndürür. */
function rest(w, ms) {
  return new Promise((resolve) => {
    const end = () => { clearTimeout(timer); w.signal.removeEventListener('abort', end); w.wake = () => {}; resolve(0); };
    const timer = setTimeout(end, ms), from = steady();
    w.wake = () => { resolve(Math.max(0, ms - (steady() - from))); end(); };
    if (w.signal.aborted) end(); else w.signal.addEventListener('abort', end);
  });
}

function backoff(attempt, err) {
  return err.retryAfter || Math.min(20000, 400 * 2 ** (attempt - 1)) * (0.75 + Math.random() * 0.5);
}

const FILE_CALLS = ['open', 'mkdir', 'rename', 'ftruncate', 'fdatasync', 'fsync', 'stat', 'lstat', 'unlink', 'rmdir', 'scandir', 'copyfile', 'statfs']; // write ve read ağda da geçer
/** Güvenlik duvarı ya da antivirüs bağlantıyı kurdurmadı. Windows bunun için dosya izniyle aynı kodu verir (WSAEACCES). */
const blocked = (e) => !!e && ['EACCES', 'EPERM'].includes(e.code) && ['connect', 'getaddrinfo', 'send', 'bind', 'listen'].includes(e.syscall || ((e.errors || [])[0] || {}).syscall);
function normalize(e) {
  if (e instanceof LuError) return e;
  const code = String((e && e.code) || ''), msg = (e && e.message) || String(e);
  if (code === 'ENOSPC' || code === 'EDQUOT') return new LuError('space', msg, { fatal: true });
  if (blocked(e)) return new LuError('blocked', msg || 'connect ' + code);
  if (['EACCES', 'EPERM', 'EROFS', 'EISDIR', 'ENOTDIR', 'ENOENT', 'EIO', 'EFBIG', 'EINVAL', 'EBUSY', 'EBADF', 'EEXIST', 'ENOTEMPTY', 'ENAMETOOLONG'].includes(code) || (e && FILE_CALLS.includes(e.syscall))) return new LuError('disk', msg, { fatal: true });
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return new LuError('tls', msg, { fatal: true });
  if (/^HPE_|^Z_|^EPROTO$|^ERR_(BROTLI|ZSTD|SSL|TLS)/.test(code)) return new LuError('badreply', msg);
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new LuError('dns', msg);
  if (['ERR_INVALID_CHAR', 'ERR_INVALID_URL', 'ERR_UNESCAPED_CHARACTERS'].includes(code) || e instanceof URIError) return new LuError('url', msg, { fatal: true });
  return new LuError('network', msg);
}

module.exports = { HttpTask, normalize, onDisk, compare, apology, writeAll, MIN_SPLIT, REFUSED };
