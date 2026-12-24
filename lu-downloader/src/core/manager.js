'use strict';
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { HttpTask, normalize, compare, apology, REFUSED } = require('./http-task');
const { FtpTask } = require('./ftp-task');
const { MediaTask, inspect } = require('./media');
const { CODES, cleanTracks, fetchTracks } = require('./subs');
const { TorrentTask, shutdownTorrents, readTorrent, MAX_FILE } = require('./torrent');
const { toMagnetURI } = require('parse-torrent');
const { Tools } = require('./tools');
const { probe, request, parsePac, answers, isPage } = require('./http');
const { listZip } = require('./zipview');
const { unzip } = require('./archive');
const { grab } = require('./grabber');
const { extractLinks, expandPattern, kindOf, magnetName, cleanUrl, exactUrl, SOLO_HOSTS } = require('./links');
const { DEFAULT_CATEGORIES, addExts, categorize, extOf } = require('./categories');
const { vague, withExt, sniff } = require('./filetype');
const { LuError, Limiter, steady, sanitizeName, Names, markWeb, flush, lost, unplugged, space, BIG, holdsBig, moveFile, exists, writeJsonAtomic, writeJsonSafe, readJson, sparse } = require('./util');

const DEFAULT_SETTINGS = {
  language: 'auto', baseDir: '', maxConcurrent: 4, connections: 16, autoConnections: true, retries: 10,
  limitOn: false, limitKB: 1024,
  speedSchedule: { on: false, from: '09:00', to: '18:00', limitKB: 512 },
  quota: { on: false, mb: 1000, hours: 1 },
  proxyMode: 'system', proxy: '', userAgent: '', conflict: 'rename', subfolder: 'none',
  clipboardWatch: true, confirmAdd: true, earlyStart: true, extractZip: false,
  notifications: true, sound: true, startWithSystem: false, closeToTray: true, miniWindow: false,
  subs: true, subLang: 'tr', subLang2: 'en', subsAuto: true, subsMode: 'file', // file: videonun yanında .srt, embed: videonun içinde, both: ikisi de
  cookiesBrowser: '', browserMinKB: 100, browserSkip: '', bridgePort: 17845,
  phoneOn: false, phonePort: 17846,
};
const hostKey = (u) => { try { return new URL(u).host; } catch { return ''; } };
const solo = (i) => SOLO_HOSTS.test(hostKey(i.url));
const sameHost = (a, b) => hostKey(a) === hostKey(b) && !(/^https:/i.test(a) && /^http:/i.test(b)); // şifreli bağlantıdan şifresize geçiş de başka site sayılır
const cleanHeaders = (h) => Object.fromEntries(['Referer', 'Cookie', 'User-Agent', 'Authorization'].map((k) => [k, h && h[k]]).filter(([, v]) => typeof v === 'string' && v && !/[\x00-\x08\x0a-\x1f\x7f]/.test(v)));
const ACTIVE = new Set(['downloading', 'verifying']);
const NET = ['network', 'dns', 'timeout', 'proxyDown', 'blocked']; // sunucuya hiç ulaşılamadı
const TASKS = { http: HttpTask, ftp: FtpTask, media: MediaTask, torrent: TorrentTask };
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const hhmm = (s) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** Başlangıç ile bitiş aynıysa bütün gün sayılır. */
function inWindow(now, from, to) { return from < to ? now >= from && now < to : now >= from || now < to; }

// ── Kayıt denetimi: eski sürümden kalan ya da bozulmuş alan uygulamanın açılmasını engellemesin ──
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const rows = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []);
const oneOf = (v, list) => (list.includes(v) ? v : list[0]);
const proxyOk = (p) => { try { return /^(https?|socks[45]?h?):$/.test(new URL(p).protocol); } catch { return false; } };

function cleanSettings(s, baseDir) {
  const o = {};
  for (const [k, d] of Object.entries(DEFAULT_SETTINGS)) {
    const v = s[k] ?? d;
    o[k] = typeof d === 'object' ? { ...d, ...obj(v) } : typeof d === 'boolean' ? !!v : typeof d === 'string' ? String(v) : v;
  }
  o.maxConcurrent = int(o.maxConcurrent, 1, 20, 4);
  o.connections = int(o.connections, 1, 32, 16);
  o.retries = int(o.retries, 0, 100, 10);
  o.limitKB = int(o.limitKB, 1, 10485760, 1024);
  o.browserMinKB = int(o.browserMinKB, 0, 10485760, 100);
  o.bridgePort = int(o.bridgePort, 1024, 65535, 17845);
  o.phonePort = int(o.phonePort, 1024, 65535, 17846);
  o.baseDir = path.isAbsolute(o.baseDir) ? o.baseDir : baseDir;
  o.language = oneOf(o.language, ['auto', 'tr', 'en']);
  o.proxyMode = oneOf(o.proxyMode, ['system', 'none', 'manual']);
  o.conflict = oneOf(o.conflict, ['rename', 'overwrite']);
  o.subfolder = oneOf(o.subfolder, ['none', 'host', 'date']);
  o.subLang = oneOf(o.subLang, Object.keys(CODES));
  o.subLang2 = oneOf(o.subLang2, ['', ...Object.keys(CODES)]);
  o.subsMode = oneOf(o.subsMode, ['file', 'embed', 'both']);
  o.proxy = o.proxy.trim();
  o.userAgent = o.userAgent.replace(/[^\x20-\x7e]/g, '').trim();
  o.quota = { on: !!o.quota.on, mb: int(o.quota.mb, 1, 1e8, 1000), hours: int(o.quota.hours, 1, 720, 1) };
  const p = o.speedSchedule, d = DEFAULT_SETTINGS.speedSchedule;
  o.speedSchedule = { on: !!p.on, from: hhmm(p.from) === null ? d.from : p.from, to: hhmm(p.to) === null ? d.to : p.to, limitKB: int(p.limitKB, 1, 10485760, 512) };
  return o;
}
function cleanQueue(q) {
  const s = obj(q.schedule), from = hhmm(s.from), to = hhmm(s.to);
  return {
    id: String(q.id || crypto.randomUUID()), name: String(q.name || '').trim().slice(0, 40) || 'Kuyruk', max: int(q.max, 0, 20, 0), active: q.active !== false,
    schedule: { on: !!(s.on && from !== null && to !== null), from: from === null ? '02:00' : s.from, to: to === null ? '08:00' : s.to, days: (Array.isArray(s.days) ? s.days : []).filter((d) => d >= 0 && d <= 6) },
  };
}
function cleanCategories(list, old = []) {
  const seen = new Set(), words = (v) => (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean);
  const out = rows(list).map((c) => ({
    id: String(c.id || crypto.randomUUID()), dir: String(c.dir || '').trim(),
    name: String(c.name || '').trim().slice(0, 40) || (old.find((o) => o.id === c.id) || {}).name || '',
    exts: [...new Set(words(c.exts).map((e) => e.toLowerCase().replace(/^\./, '')).filter(Boolean))], hosts: words(c.hosts),
  })).filter((c) => c.name && !seen.has(c.id) && seen.add(c.id));
  if (!out.some((c) => c.id === 'other')) out.push(structuredClone(DEFAULT_CATEGORIES.at(-1)));
  return out;
}
const SYNC_MS = 10000;
/** Kayıtlı bir ânın üstünden geçen süre. Saat o zaman ileriyse an gelecekte kalır; bir daha hiç dolmamasın diye çok eski sayılır. */
const ago = (at, now = Date.now()) => (at > now ? Infinity : now - (at || 0));
const BOOT = Math.round(Date.now() / 1000 - os.uptime()); // bilgisayarın açılış anı
/** Yeni kaydın alanları; eski kayıtta eksik kalanlar da buradan tamamlanır. */
const blank = () => ({
  name: '', nameFixed: false, category: 'other', categoryFixed: false, dir: '', dirFixed: false, queue: 'main', status: 'queued', size: -1, downloaded: 0, segments: [],
  headers: {}, mirrors: [], connections: 0, limitKB: 0, checksum: null, media: null, error: null, autoRetry: 0, retryAt: 0, added: Date.now(), finished: 0, speed: 0, order: 0,
});
const whole = (segments, size) => segments.every((g) => g && Number.isInteger(g.s) && g.s >= 0 && g.s <= g.p && g.p <= g.e + 1 && g.e < size), got = (segments) => segments.reduce((n, g) => n + g.p - g.s, 0);
function cleanItem(raw) {
  if (typeof raw.id !== 'string' || typeof raw.url !== 'string' || !Object.hasOwn(TASKS, raw.kind)) return null;
  const d = blank(), it = { ...d, ...raw };
  for (const k of Object.keys(d)) if (d[k] !== null && (it[k] === null || typeof it[k] !== typeof d[k] || Array.isArray(it[k]) !== Array.isArray(d[k]))) it[k] = d[k];
  for (const k of ['partPath', 'path', 'replacePath', 'finalUrl']) if (typeof it[k] !== 'string') it[k] = null;
  if (!whole(it.segments, it.size)) { it.segments = []; it.downloaded = 0; } else if (it.segments.length) it.downloaded = got(it.segments);
  if (ACTIVE.has(it.status)) it.status = 'queued'; else if (!['queued', 'paused', 'completed', 'error'].includes(it.status)) it.status = 'paused';
  if (it.status === 'error' && !obj(it.error).code) it.error = { code: 'unknown' };
  if (!HASH.test(it.infoHash)) delete it.infoHash; // dosya yolunda kullanılıyor
  delete it.tracks; for (const k of ['texts', 'subs']) if (it[k]) it[k] = rows(it[k]);
  const near = (f) => typeof f === 'string' && path.dirname(f) === path.dirname(it.path || it.partPath || it.replacePath || path.join(it.dir, 'x')); // silinebilecek dosyalar: yalnızca indirmenin yanındakiler
  if (it.extras) it.extras = (Array.isArray(it.extras) ? it.extras : []).filter(near);
  if (it.unpackTo && !near(it.unpackTo)) delete it.unpackTo;
  return Object.assign(it, { name: it.name || it.url, speed: 0, phase: null, retryAt: 0, autoRetry: 0, rerun: false, behind: false });
}
const HASH = /^[0-9a-f]{40}$/;
const mirrorList = (v) => (Array.isArray(v) ? v : []).map((m) => exactUrl(String(m).trim())).filter((m) => m && /^https?:/.test(m)).slice(0, 8);
const magnetHash = (u) => (/\burn:btih:(\w+)/i.exec(u) || [0, ''])[1].toLowerCase();
/** Aynı indirme mi? Videoda kalite ve kesit de ayırt edicidir; torrentte yalnızca içeriğin kimliğine bakılır. */
const sameKey = (i) => i.kind === 'torrent' ? 'torrent ' + (i.infoHash || magnetHash(i.url) || i.url) : [i.kind, i.url, ...(i.kind === 'media' ? [(i.media || {}).quality || 'best', (i.media || {}).from || '', (i.media || {}).to || ''] : [])].join(' ');

/**
 * Bütün indirmelerin sahibi. Arayüzden habersizdir; olay yayar:
 * 'change' (id), 'removed' (id), 'done' (item), 'failed' (item), 'idle', 'meta'
 */
class Manager extends EventEmitter {
  constructor({ dataDir, downloadsDir, crypt, systemProxy }) {
    super();
    this.dataDir = dataDir;
    this.systemProxy = systemProxy || null; // async (url) -> PAC yanıtı
    this.proxyCache = new Map();
    this.proxy = Object.assign((u) => this.proxyFor(u), { lost: (p) => { const hit = this.proxyCache.get(p); if (!hit || steady() - hit.at > 1000) this.proxyCache.clear(); } }); // lost: bu proxy'ye bağlanılamadı, sistem ayarı ya da ağ değişmiş olabilir
    this.crypt = crypt || null; // { encrypt(str) -> str, decrypt(str) -> str }
    this.file = path.join(dataDir, 'state.json');
    const st = this.load();
    this.usual = path.join(downloadsDir, 'Lu Downloader'); this.settings = cleanSettings(obj(st.settings), this.usual);
    if (this.settings.proxy && !obj(st.settings).proxyMode) this.settings.proxyMode = 'manual';
    if (!proxyOk(this.settings.proxy)) this.settings.proxy = '';
    this.categories = rows(st.categories).length ? cleanCategories(st.categories) : structuredClone(DEFAULT_CATEGORIES);
    if (st.v < 2) addExts(this.categories);
    this.queues = rows(st.queues).map(cleanQueue);
    if (!this.queues.some((q) => q.id === 'main')) this.queues.unshift(cleanQueue({ id: 'main', name: 'Ana kuyruk', schedule: { days: [0, 1, 2, 3, 4, 5, 6] } }));
    const use = obj(st.stats);
    this.stats = { days: obj(use.days), cats: obj(use.cats), total: Number(use.total) || 0, count: Number(use.count) || 0 };
    this.logins = rows(st.logins).filter((l) => typeof l.host === 'string' && l.user).map((l) => ({ ...l, pass: this.open(l.pass) }));
    this.quotaUse = { start: Number(obj(st.quotaUse).start) || 0, bytes: Number(obj(st.quotaUse).bytes) || 0 };
    this.projects = rows(st.projects).filter((p) => typeof p.url === 'string').map((p) => ({ depth: 0, filter: '', every: 24, last: 0, found: 0, ...p, seen: Array.isArray(p.seen) ? p.seen : [], error: typeof p.error === 'string' ? { code: p.error } : p.error || null }));
    this.hostConns = obj(st.hostConns); // site -> { n, at, cap }: en iyi bağlantı sayısı; cap: sunucunun izin verdiği üst sınır
    this.names = new Names();
    this.items = new Map();
    this.offline = this.looking = false; this.looked = -Infinity; this.fresh = steady(); // bkz. look() ve needed()
    this.unsure = new Map(); // bitmiş ama diske işlenmesi sürenler: öğe -> elektrik kesilirse dönülecek yer
    this.loose = new Map(); // program aniden kapanmıştı: inenlerin bir bölümü daha diske işlenmemiş olabilir. öğe -> kesin olan ilerleme
    // Bilgisayar o günden beri kapanmadıysa yazılan her şey yerindedir: uygulama aniden kapansa bile inenler sayılır.
    const same = Math.abs((Number(st.boot) || 0) - BOOT) < 10;
    for (const { live, unsure, ...raw } of rows(st.items)) {
      const it = cleanItem(same && live ? { ...raw, ...obj(live) } : raw);
      if (!it) continue;
      if (it.secret) {
        try { const { jar, tracks, ...h } = JSON.parse(this.open(it.secret) || '{}'); Object.assign(it.headers, h); if (rows(jar).length) it.jar = rows(jar); if (cleanTracks(tracks).length) it.tracks = cleanTracks(tracks); } catch {}
        delete it.secret;
      }
      if (!path.isAbsolute(it.dir)) it.dir = this.dirFor(it.category, it.url);
      this.names.hold(it.partPath);
      if (it.kind === 'torrent' && it.status !== 'completed') this.names.hold(it.path);
      this.items.set(it.id, it); if (it.status !== 'completed') { if (same && live) this.loose.set(it.id, { segments: rows(raw.segments), downloaded: Number(raw.downloaded) || 0 }); } else if (unsure) this.unsure.set(it.id, obj(unsure));
    }
    this.tasks = new Map();
    this.orphans = new Map(); // silinen kategorideki indirmeler: { indirme, eski kategorisi }
    this.early = null; this.earlyNo = 0; this.chasing = 0; this.dropping = Promise.resolve(); // ekleme penceresi açıkken arkada inen dosya; silinmekte olan öncekiler
    if (typeof st.early === 'string' && st.early.endsWith('.lupart')) fs.promises.rm(st.early, { force: true }).catch(() => {}); // o sırada uygulama kapanmış
    this.settling = new Map(); // yeni biten, hâlâ diske işlenen dosyalar
    this.turns = new Map(); // öğe -> bitmiş dosyasıyla sürmekte olan iş
    this.renewing = new Set(); this.reading = new Map(); // öğe -> inmekte olan sayfa altyazıları
    this.global = new Limiter(); this.cap = 0; this.shares = new Map(); this.rates = new Map();
    this.itemLimiters = new Map();
    this.counters = new Map(); this.left = 0; // left: son ölçümden sonra biten indirmelerin sayılmamış baytları
    this.history = new Array(120).fill(0);
    this.speed = 0;
    this.windows = new Map();
    this.tools = new Tools({ dir: path.join(dataDir, 'araclar'), proxy: this.proxy, onProgress: (p) => this.emit('tools', p) });
    this.notes = new Set(); const back = this.recover(same, Array.isArray(st.notes) ? st.notes : []);
    for (const [id, was] of [...this.unsure]) { const it = this.items.get(id); if (same) this.land(it, was); else this.undo(it, was, true); }
    for (const it of back) if (this.zipped(it)) this.aside(it);
    for (const it of this.items.values()) if (it.unpackTo && it.extracted) { if (it.status !== 'completed') delete it.unpackTo; else if (same) this.rested(it); else it.extracted = null; } // çıkanlar diske yazılmamış olabilir, yeniden açılır
    if (this.notes.size || (st.items && !same)) this.save(); // "bilgisayar yeniden açıldı" bilgisi şüpheliler geri alınmadan yazılırsa, şimdi bir daha kapanınca onlara güvenilirdi
    this.applyLimit();
    this.timers = [setInterval(() => this.sample(), 500), setInterval(() => this.clock(), 5000)];
    this.clock();
    this.pump();
    for (const [id, f] of this.loose) flush(this.items.get(id).partPath).then(() => { if (this.loose.get(id) === f && this.loose.delete(id)) this.touch(); }, () => {});
    for (const it of this.items.values()) if (it.status === 'completed' && it.unpackTo && !it.extracted) { this.names.hold(it.unpackTo); this.inTurn(it, () => this.unpack(it)); }
    for (const it of this.items.values()) if (it.status === 'completed' && (it.tracks || it.texts)) this.addTexts(it).catch(() => {});
    for (const it of this.items.values()) if (it.status === 'completed' && it.partPath) this.dropPart(it); // başka diske taşınırken kapanmış: dosya eski yerinde sağlam
  }

  // ── Kayıt ──────────────────────────────────────────────
  seal(s) { return s && this.crypt ? this.crypt.encrypt(s) : ''; }
  open(s) { try { return s && this.crypt ? this.crypt.decrypt(s) : ''; } catch { return ''; } }

  /** Kayıt okunamıyorsa son açılıştaki yedeğine döner. */
  load() {
    const spare = path.join(this.dataDir, 'state.yedek.json'), there = fs.existsSync(this.file);
    let st = readJson(this.file, null);
    if (!there) return {};
    if (rows([st]).length) { try { fs.copyFileSync(this.file, spare); } catch {} } else st = readJson(spare, null);
    return obj(st);
  }

  snapshot() {
    const items = [...this.items.values()].map((it) => {
      const { speed, phase, peers, headers = {}, ...rest } = it;
      // Süren indirmede yalnızca diske indiği kesin olan bölüm "inmiş" yazılır; live: işletim sistemine verilen bölüm.
      const t = this.tasks.get(it.id), firm = it.status !== 'completed' && (t && t.written ? t.safe || { segments: [], downloaded: 0 } : this.loose.get(it.id));
      if (firm) Object.assign(rest, firm, { live: { segments: it.segments, downloaded: it.downloaded } });
      // Çerez ve kimlik bilgisi diske yalnızca işletim sisteminin anahtarıyla şifreli yazılır.
      const { Cookie, Authorization, ...open } = headers, { jar, tracks, ...plain } = rest;
      const secret = Cookie || Authorization || jar || tracks ? this.seal(JSON.stringify({ Cookie, Authorization, jar, tracks })) : '', unsure = it.status === 'completed' && this.unsure.get(it.id);
      return { ...plain, headers: open, ...(secret ? { secret } : {}), ...(unsure ? { unsure } : {}) };
    });
    return {
      v: 2, boot: BOOT, settings: { ...this.settings, ...(this.settings.baseDir === this.usual ? { baseDir: '' } : {}) }, categories: this.categories, queues: this.queues, stats: this.stats, items, quotaUse: this.quotaUse, projects: this.projects, hostConns: this.hostConns,
      notes: [this.noteNo || 0, ...[...this.notes].filter((n) => !n.done).map((n) => n.no)], // yer defterinin son satırı ve o sırada bitmemiş olanlar
      logins: this.logins.map((l) => ({ ...l, pass: this.seal(l.pass) })), ...(this.early && this.early.it.partPath ? { early: this.early.it.partPath } : {}),
    };
  }
  saveFailed(e) {
    if (steady() - (this.failedAt || 0) < 3e5) return; // disk doluyken aynı uyarıyı yineleme
    this.failedAt = steady(); this.emit('saveError', e.message);
  }
  /** Hemen yazar; kapanırken ve sınamalarda kullanılır. */
  save() {
    clearTimeout(this.saveTimer); this.saveTimer = null; this.saveNo = (this.saveNo || 0) + 1;
    if (this.left) { this.count(this.left); this.left = 0; }
    const clear = this.noted();
    try { writeJsonAtomic(this.file, this.snapshot()); clear(); } catch (e) { this.saveFailed(e); }
  }
  /**
   * Süren indirmeleri ara ara diske işler. Windows bu sırada o dosyaya yazmayı durdurur (512 MB'ta 3 sn ölçüldü);
   * bu yüzden kısa indirmelerde hiç yapılmaz, işlem uzadıkça da seyrekleşir.
   */
  async sync(now = steady()) {
    if (this.flushing || this.closing) return;
    this.flushing = true; let done = 0;
    try {
      for (const t of [...this.tasks.values()]) {
        if (!t.checkpoint || now < (t.flushAt ||= now + SYNC_MS)) continue;
        const t0 = steady(); await t.checkpoint().catch(() => {}); done++;
        t.flushAt = steady() + Math.max(SYNC_MS, (steady() - t0) * 50);
      }
    } finally { this.flushing = false; }
    if (done) this.touch();
  }
  /** Windows kapanırken uygulamaya birkaç saniye verir: inenler diske işlenir, ilerleme yazılır. */
  hurry() {
    const end = steady() + 2500;
    for (const t of this.tasks.values()) if (t.checkpointNow && steady() < end) { try { t.checkpointNow(); } catch {} }
    this.save(); const left = this.unsure.size;
    for (const id of [...this.unsure.keys()]) { const it = this.items.get(id); if (!it || it.kind === 'torrent' || steady() > end) continue; try { const h = fs.openSync(it.path, 'r+'); try { fs.fdatasyncSync(h); } finally { fs.closeSync(h); } this.unsure.delete(id); } catch {} }
    if (this.unsure.size < left) this.save();
  }
  /** Çalışırken arka planda yazar. */
  async persist() {
    if (this.closing) return;
    if (this.persisting) { this.unsaved = true; return; }
    clearTimeout(this.saveTimer); this.saveTimer = null; this.lastSave = steady();
    this.persisting = true; this.unsaved = false;
    try {
      const no = (this.saveNo = (this.saveNo || 0) + 1), clear = this.noted(); let ok;
      await writeJsonSafe(this.file, this.snapshot(), () => (ok = no === this.saveNo)); if (ok) clear();
    } catch (e) { this.saveFailed(e); } finally { this.persisting = false; this.lastSave = steady(); }
    if (this.unsaved) this.touch();
  }
  /** Durgunken gelen ilk değişiklik hemen, sonrakiler saniyede bir yazılır. Binlerce indirmenin kaydı arayüzü bekletir, orada acele edilmez. */
  touch() { if (!this.saveTimer && !this.closing) this.saveTimer = setTimeout(() => this.persist(), Math.max(30, this.items.size / 20, (this.lastSave || 0) + 1000 - steady())); }

  // ── Yer defteri ────────────────────────────────────────
  /**
   * Kayıt saniyede bir yazılır. O arada oluşan ya da yeri değişen dosya önce buraya işlenir: uygulama kayda geçmeden kapanırsa açılışta buradan
   * öğrenilir, ikinci kez inmez. Dönen işlev işin öğeye geçtiğini bildirir; satırı ondan sonraki kayıt siler.
   */
  note(it, o) {
    const no = (this.noteNo = (this.noteNo || 0) + 1), n = { no, line: JSON.stringify([it.id, o, no]) + '\n' }; if (this.log === null) return () => {}; // uygulama kapandı
    this.notes.add(n);
    try { if (this.log === undefined) this.relog(); else this.logAt += fs.writeSync(this.log, n.line, this.logAt); } catch {}
    return () => { n.done = true; };
  }
  /** Defterde yalnızca bekleyenler kalır. Yenisi yazılmadan eskisi kısaltılmaz: arada kapanırsa kalan eski satırlar numarasından tanınır. */
  relog() {
    if (this.log === undefined) this.log = fs.openSync(this.file + '.yer', fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
    let at = 0; for (const n of this.notes) at += fs.writeSync(this.log, n.line, at);
    fs.ftruncateSync(this.log, at); this.logAt = at;
  }
  /** Şu ana dek öğeye geçenler. Dönen işlev, kayıt diske yazılınca onları defterden siler. */
  noted() {
    const old = [...this.notes].filter((n) => n.done);
    return () => { if (!old.length || this.log === null) return; for (const n of old) this.notes.delete(n); try { this.relog(); } catch {} };
  }
  /** Dosya yerini değiştirmek üzere. rest: yanındaki dosyalar [eski yeri, yeni yeri]. */
  async moving(it, from, to, set, rest) { const { size, mtimeMs: mtime } = await fs.promises.stat(from); return this.note(it, { from, to, size, mtime, set, rest }); }
  /** Son kayıttan sonra olanları açılışta defterden öğelere işler. Yeni bitmiş sayılanları döndürür. last, open: kayıt yazılırken defterin son satırı ve bitmemiş olanlar. */
  recover(same, [last = 0, ...open]) {
    this.noteNo = Number(last) || 0; const back = new Set(), drop = new Set(), full = (p) => typeof p === 'string' && path.isAbsolute(p); let lines; try { lines = fs.readFileSync(this.file + '.yer', 'utf8').split('\n').filter(Boolean); } catch { return back; }
    const list = lines.map((l) => { try { const [id, o, no] = JSON.parse(l); this.notes.add({ no, line: l + '\n', done: true }); if (!(no > last || open.includes(no))) return [null, {}]; this.noteNo = Math.max(this.noteNo, no); return [this.items.get(id), obj(o)]; } catch { return [null, {}]; } });
    for (const [n, [it, o]] of list.entries()) {
      try {
        const done = it && it.status === 'completed';
        if (full(o.tmp) && o.tmp.endsWith('.lupart')) drop.add(o.tmp); // başka diske yarım kopya
        if (full(o.partPath) && o.partPath.endsWith('.lupart')) {
          if (!it || done) drop.add(o.partPath); // eklenmesi ya da yeniden indirilmesi kayda geçmemiş
          else { // yarım dosyası yeni açılmış: kayıttaki eskisi silinmişti, ilerlemesi de onundu
            if (it.partPath && it.partPath !== o.partPath) { this.names.release(it.partPath); if (it.partPath.endsWith('.lupart')) drop.add(it.partPath); }
            Object.assign(it, { partPath: o.partPath, segments: [], downloaded: 0 }); delete it.mark; this.loose.delete(it.id); this.names.hold(o.partPath);
          }
        } else if (it && full(o.torrent)) { if (it.kind === 'torrent' && !it.path && !done) { this.names.hold((it.path = o.torrent)); it.ownPath = o.own === true; } } // yarım klasöründen sürer
        else if (it && full(o.unpackTo) && path.dirname(o.unpackTo) === path.dirname(done ? it.path : it.partPath)) it.unpackTo = o.unpackTo;
        else if (it && (it.texts || it.tracks) && Array.isArray(o.texts)) { for (const p of o.texts) if (full(p) && path.dirname(p) === it.dir) fs.rmSync(p, { force: true }); } // birazdan baştan yazılacak altyazı
        else if (it && full(o.from) && full(o.to) && this.replay(it, o, same, list.slice(n + 1).some(([i, x]) => i === it && x.from === o.to))) back.add(it);
      } catch {}
    }
    for (const p of drop) if (!this.names.has(p)) fs.promises.rm(p, { recursive: true, force: true }).catch(() => {});
    return back;
  }
  /** Taşınması kayda geçmemiş dosyayı öğesine bağlar; indirmeyi bitirdiyse true döndürür. rest: yanındakiler, yalnızca yeni inen dosyada bulunur; onward: aynı dosya sonra bir daha taşınmış. */
  replay(it, { from, to, size, mtime, set, rest }, same, onward) {
    const stat = (p) => { try { return fs.statSync(p); } catch { return null; } }, a = stat(from), b = stat(to), old = it.path, was = it.status === 'completed', fresh = Array.isArray(rest), over = to === (was ? old : it.replacePath);
    if (a && !b && over && was && fresh) { this.undo(it, { from, over }); return false; } // eskisinin yerine inen geri alınırken yine kapanmış
    // Aynı diskte kaynak duruyorsa taşınmamıştır; başka diskte kopya hazırdır, kaynağı silinememiştir. Orada adaşı eski bir dosya mı duruyor diye boyuna ve tarihine bakılır (bellek kartlarında 2 sn'lik adım).
    if (b ? (a && a.dev === b.dev) || (!b.isDirectory() && b.size !== size) || (same && b.mtimeMs < mtime - 2100) : a || !onward || !was) return false;
    if (!same && !a && !it.onair && (!was || fresh)) {
      if (!b) { this.unsure.set(it.id, { from }); it.path = to; return false; } // sonraki satırda bir daha taşınıyor, orada geri alınır
      const { segments, downloaded } = was ? {} : it; it.path = to; this.undo(it, { from: it.partPath || from, segments, downloaded, over }); // bitmiş kayıttaki ilerleme önceki indirmenindi
      for (const [x, y] of fresh ? rest : []) if (path.dirname(y) === path.dirname(to) && !stat(x)) fs.rmSync(y, { force: true }); // altyazısı da yeniden yazılacak
      return false;
    }
    if (a && [it.path, it.partPath].includes(from)) fs.promises.rm(from, { recursive: true, force: true }).catch(() => {});
    Object.assign(it, obj(set), { path: to, dir: path.dirname(to), name: path.basename(to) });
    const shift = (x, y) => { if (stat(x)) try { fs.renameSync(x, y); } catch { return x; } return onward || stat(y) ? y : x; }; // altyazıları da yanına
    if (was && !fresh) { it.extras = (it.extras || []).map((x) => (x.startsWith(stem(old) + '.') ? shift(x, stem(to) + x.slice(stem(old).length)) : x)); return false; }
    if (was) { it.extracted = null; delete it.unpackTo; if (!over) { delete it.extras; delete it.subs; } } // kayıttaki, bir önceki indirmenin sonucuydu
    if (fresh && rest.length) it.extras = rest.map(([x, y]) => shift(x, y)).filter((x) => path.dirname(x) === it.dir && stat(x));
    if (it.partPath === from) { this.names.release(from); it.partPath = null; } // videonun çalışma klasörünü açılış siler
    this.land(it, same && !it.onair ? { from, over } : null); // canlı kayıt yerine zaten sağlam konmuştu
    delete it.onair; delete it.recat; Object.assign(it, { replacePath: null, size: b.size, downloaded: b.size });
    this.finish(it, Math.round(b.ctimeMs)); if (it.kind !== 'http') markWeb(to); return true;
  }
  /**
   * Bilgisayar, biten dosya daha diske işlenmeden aniden kapanmış: boyu tam görünse de içi eksik olabilir. Dosya yarım adına döner, diske indiği kesin olan
   * yerden sürer. Dönemiyorsa (video) baştan iner ve onun yerini alır; torrentin parçaları yeniden denetlenir. counted: istatistiğe girmişti.
   */
  undo(it, { from, segments, downloaded, over }, counted) {
    this.unsure.delete(it.id); const at = it.path, here = !!at && fs.existsSync(at), there = typeof from === 'string' && from.endsWith('.lupart') && path.isAbsolute(from) && fs.existsSync(from);
    if (!here && !there) return; // kullanıcı silmiş ya da taşımış
    if (counted) this.uncount(it);
    if (it.status === 'completed') it.status = 'queued';
    Object.assign(it, { finished: 0, extracted: null, checksumOk: null }); this.touch(); if (it.kind === 'torrent') return this.names.hold(at);
    const good = Array.isArray(segments) && segments.length && whole(segments, it.size); Object.assign(it, { path: null, segments: good ? segments : [], downloaded: good ? got(segments) : it.kind === 'ftp' && Number.isInteger(downloaded) && downloaded > 0 && downloaded <= it.size ? downloaded : 0 });
    try {
      if (it.kind === 'media' || (here && there) || !String(from).endsWith('.lupart')) throw 0;
      if (here) fs.renameSync(at, from); it.partPath = from; this.names.hold(from); if (over) it.replacePath = at;
    } catch { Object.assign(it, { segments: [], downloaded: 0, replacePath: at }); }
    if (it.kind === 'media') { for (const f of it.extras || []) fs.rmSync(f, { force: true }); delete it.extras; delete it.subs; }
  }
  uncount(it) { this.stats.count--; const c = this.stats.cats[it.category]; if (c) { c.n--; c.b -= Math.max(0, it.size); } }
  /** Toplu işlerde sıraya ve ayarların arayüze iletilmesine yalnızca en sonda bakılır. */
  batch(run) {
    this.held = (this.held || 0) + 1;
    try { return run(); }
    finally { if (!--this.held) { if (this.metaHeld) { this.metaHeld = false; this.emit('meta'); } this.pump(); } }
  }
  metaChanged() { if (this.held) this.metaHeld = true; else this.emit('meta'); }
  changed(it) { this.emit('change', it.id); this.touch(); }
  /** Dinleyicideki hata (ör. bildirim gösterilemedi) indirmeyi başarısız saymasın. */
  tell(...a) { try { this.emit(...a); } catch (e) { process.emit('uncaughtException', e); } }

  // ── Ayarlar ────────────────────────────────────────────
  setSettings(patch) {
    const s = cleanSettings({ ...this.settings, ...patch }, this.settings.baseDir);
    if (s.proxy && !proxyOk(s.proxy)) throw new LuError('proxy');
    this.proxyCache.clear();
    this.settings = s;
    this.applyLimit(); this.refill(); this.pump(); this.touch(); this.emit('meta');
    return s;
  }

  applyLimit() {
    const s = this.settings, d = new Date(), now = d.getHours() * 60 + d.getMinutes();
    const a = hhmm(s.speedSchedule.from), b = hhmm(s.speedSchedule.to);
    let kb = s.limitOn ? s.limitKB : 0;
    this.scheduledLimit = !!(s.speedSchedule.on && a !== null && b !== null && inWindow(now, a, b));
    if (this.scheduledLimit) kb = kb ? Math.min(kb, s.speedSchedule.limitKB) : s.speedSchedule.limitKB;
    if (kb * 1024 !== this.cap) { this.cap = kb * 1024; this.deal(); }
  }
  /**
   * Hız sınırı bütün indirmelerin toplamıdır. Normal indirmeler ortak sayaçtan (global) geçer; yt-dlp ve torrent kendi içinde
   * sınırlandığından onlara pay verilir. Payını doldurmayanın artanı ötekilere kalır. Saniyede iki kez yeniden bakılır.
   */
  deal() {
    const FREE = 1e15, cap = this.cap, old = this.shares, all = new Map(), own = (it) => (it.limitKB ? it.limitKB * 1024 : FREE);
    const put = (k, v, max) => { const g = all.get(k) || { n: 0, v: 0, max: 0 }; g.n++; g.v += v; g.max += max; all.set(k, g); };
    let left = cap || FREE * 99, n = 0;
    for (const [id, t] of this.tasks) {
      const it = this.items.get(id), v = this.rates.get(id) || 0; if (!it) continue;
      const m = it.media || {}; // toplu eklemede boş kalır
      if (t instanceof MediaTask && (it.onair || m.from || m.to)) left = Math.max(cap / 20, left - v); // FFmpeg indirir, sınırlanamaz: harcadığı ötekilerden düşülür
      else if (t instanceof MediaTask) put(id, v, own(it)); else if (it.kind === 'torrent') put('torrent', v, own(it)); else put('web', v, FREE);
    }
    if (this.early && !this.early.done) put('web', FREE, FREE);
    const now = (this.shares = new Map());
    for (const [k, g] of all) { n += g.n; g.need = Math.min(g.max, !cap || !old.has(k) || g.v > old.get(k) * 0.8 ? FREE : Math.max(g.v * 1.3, cap / 20)); } // payını dolduran daha fazlasını da ister
    for (const [k, g] of [...all].sort(([, a], [, b]) => a.need / a.n - b.need / b.n)) { const s = Math.min(g.need, (left * g.n) / n); now.set(k, s); left -= s; n -= g.n; }
    const open = [...all].filter(([k, g]) => now.get(k) < g.max), sum = open.reduce((a, [, g]) => a + g.n, 0);
    for (const [k, g] of open) now.set(k, Math.min(g.max, now.get(k) + (left * g.n) / sum));
    const rate = (k) => { const s = now.has(k) ? now.get(k) : cap || FREE; return s < FREE ? Math.max(1, Math.floor(s)) : 0; }, far = (a, b) => !a !== !b || Math.abs(a - b) > b * 0.03;
    if (far(this.global.rate, rate('web'))) this.global.setRate(rate('web'));
    for (const [id, t] of this.tasks) if (t instanceof MediaTask && now.has(id) && far(t.rate || 0, rate(id))) t.limit(rate(id));
    const c = this.torrentClient, r = rate('torrent');
    if (c && far(this.torrentRate || 0, r)) { this.torrentRate = r; c.throttleDownload(r || -1); c.throttleUpload(r ? Math.max(10240, Math.floor(r / 4)) : -1); }
  }

  setCategories(list) {
    const out = (this.categories = cleanCategories(list, this.categories)), has = (id) => out.some((c) => c.id === id);
    for (const it of this.items.values()) { // silinen kategorinin dosyaları Diğer'de görünür, silme geri alınırsa yerlerine döner
      const old = this.orphans.get(it.id), to = !has(it.category) ? 'other' : it.category === 'other' && has(old) ? old : it.category;
      if (to === it.category) continue;
      if (to === 'other') this.orphans.set(it.id, it.category); else this.orphans.delete(it.id);
      it.category = to; this.changed(it);
    }
    this.touch(); this.emit('meta');
  }
  setLogins(list) {
    this.logins = list.filter((l) => l.host && l.user).map((l) => {
      const old = this.logins.find((o) => o.id === l.id);
      return { id: l.id || crypto.randomUUID(), host: l.host.trim().toLowerCase(), user: l.user, pass: l.pass || (old && old.pass) || '' };
    });
    this.touch(); this.emit('meta');
  }
  authFor(host) {
    const l = this.logins.find((x) => x.host === host.toLowerCase() || x.host === host.toLowerCase().split(':')[0]);
    return l ? { user: l.user, pass: l.pass } : null;
  }

  catDir(c) { return path.isAbsolute(c.dir) ? c.dir : path.join(this.settings.baseDir, ...c.dir.split(/[\\/]+/).filter((p) => p && p !== '..').map(sanitizeName)); }
  dirFor(catId, url, at = Date.now()) {
    let dir = this.catDir(this.categories.find((x) => x.id === catId) || { dir: '' });
    if (this.settings.subfolder === 'host') { try { dir = path.join(dir, sanitizeName(new URL(url).hostname.replace(/^www\./, '') || 'diğer')); } catch {} }
    if (this.settings.subfolder === 'date') { const d = new Date(at); dir = path.join(dir, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
    return dir;
  }

  // ── Ekleme ─────────────────────────────────────────────
  index() {
    const urls = new Map(); let order = 0;
    for (const i of this.items.values()) { const k = sameKey(i); if (!urls.has(k) || i.status !== 'completed') urls.set(k, i); order = Math.max(order, i.order); }
    return { urls, order };
  }
  add(o, ix = this.index()) {
    const url = exactUrl(String(o.url || '').trim());
    const kind = url && (['media', 'http'].includes(o.kind) && /^https?:/i.test(url) ? o.kind : kindOf(url));
    if (!kind) throw new LuError('url');
    const key = sameKey({ kind, url, media: o.media }), dup = ix.urls.get(key);
    if (dup && !o.allowDuplicate) {
      if (dup.status !== 'completed' || o.skipDuplicate) { const e = new LuError('duplicate'); e.id = dup.id; throw e; }
    }
    const it = this.take(o.early, this.make(o, url, kind, ++ix.order));
    ix.urls.set(key, it);
    this.items.set(it.id, it);
    this.changed(it);
    if (it.tracks) this.texts(it); // adreslerin süresi dolmadan
    if (o.now) this.start(it.id); else this.pump();
    return it.id;
  }
  make(o, url, kind, order) {
    const headers = cleanHeaders(o.headers);
    let name = o.name ? sanitizeName(o.name) : '';
    if (!name && ['http', 'ftp'].includes(kind)) { try { name = sanitizeName(decodeURIComponent(new URL(url).pathname.split('/').pop()) || new URL(url).hostname); } catch { name = 'indirme'; } }
    if (!name && kind === 'torrent') name = magnetName(url);
    const auto = this.typeOf({ kind, name, url, media: obj(o.media) });
    const category = this.categories.some((c) => c.id === o.category) ? o.category : this.categories.some((c) => c.id === auto) ? auto : 'other';
    return {
      ...blank(), id: crypto.randomUUID(), kind, url, name: name || url, nameFixed: !!o.name && !!o.keepName, category, categoryFixed: !!o.category,
      dir: o.dir && path.isAbsolute(o.dir) ? o.dir : this.dirFor(category, url), dirFixed: !!o.dir,
      queue: this.queues.some((q) => q.id === o.queue) ? o.queue : 'main', status: o.paused ? 'paused' : 'queued',
      headers, mirrors: mirrorList(o.mirrors),
      connections: o.connections ? int(o.connections, 1, 32, 16) : 0, limitKB: o.limitKB ? int(o.limitKB, 1, 10485760, 0) : 0,
      checksum: normalizeSum(o.checksum), media: o.media || null, order,
      ...(kind === 'media' && o.again ? { again: true } : {}), // kopan canlı yayının devamı
      ...(kind === 'http' && o.orVideo ? { orVideo: String(o.orVideo) } : {}), // dosya değil web sayfası çıkarsa içindeki video bu kalitede iner
      ...(kind === 'media' && rows(o.jar).length ? { jar: rows(o.jar).slice(0, 300) } : {}),
      ...(['media', 'http'].includes(kind) && cleanTracks(o.tracks).length ? { tracks: cleanTracks(o.tracks) } : {}),
      ...(kind === 'torrent' && HASH.test(magnetHash(url)) ? { infoHash: magnetHash(url) } : {}),
    };
  }

  // ── Önden indirme ──────────────────────────────────────
  /** Ekleme penceresi açıkken dosya arkada inmeye başlar. Listede görünmez: kullanıcı onaylayınca kaldığı yerden sürer, vazgeçerse silinir. */
  async startEarly(o) {
    const no = ++this.earlyNo; await this.dropEarly(); if (no !== this.earlyNo) return null; // bu arada başka adrese geçilmiş
    const url = exactUrl(String(o.url || '').trim());
    if (!this.settings.earlyStart || !/^https?:/i.test(url || '') || this.closing || this.quotaUntil || this.tasks.size >= this.settings.maxConcurrent) return null;
    const dup = this.index().urls.get(sameKey({ kind: 'http', url })); if (dup && dup.status !== 'completed') return null; // zaten listede
    const it = this.make({ headers: o.headers }, url, 'http', 0), e = (this.early = { it, task: new HttpTask(it, this.ctx(it)) });
    e.job = e.task.run(); e.job.then(() => { e.done = true; }, () => { e.failed = true; }).then(() => this.pump());
    return it.id;
  }
  /** Vazgeçilen indirmeyi siler; silinmesi süren varsa onu da bekler. */
  dropEarly(id) {
    const e = this.early; if (!e || (id && e.it.id !== id)) return this.dropping;
    this.early = null; e.task.stop(); return (this.dropping = this.dropping.then(() => this.clearEarly(e)));
  }
  async clearEarly(e) {
    await e.job.catch(() => {});
    await this.dropPart(e.it); this.itemLimiters.delete(e.it.id); this.counters.delete(e.it.id); this.touch();
    // Yalnızca bunun için açılan klasörler de gider; içinde bir şey varsa durur.
    const busy = (d) => [...this.tasks.keys()].some((k) => (this.items.get(k) || {}).dir === d);
    try { for (let d = e.it.dir; e.made && d.startsWith(e.made) && !busy(d); d = path.dirname(d)) await fs.promises.rmdir(d); } catch {}
  }
  /** Onaylanan indirme önden başlamışsa onu penceredeki seçimlerle listeye alır; uymuyorsa (başka sayfa bilgisi, başka disk, hata) baştan indirilir. */
  take(id, it) {
    const e = this.early; if (!id || !e || e.it.id !== id) return it;
    const own = e.it, far = path.parse(it.dir).root !== path.parse(own.partPath || it.dir).root && own.downloaded < own.size / 2;
    if (e.failed || far || it.kind !== 'http' || it.url !== own.url || JSON.stringify(it.headers) !== JSON.stringify(own.headers)) { this.dropEarly(); return it; }
    this.early = null;
    for (const k of ['nameFixed', 'category', 'categoryFixed', 'dir', 'dirFixed', 'queue', 'mirrors', 'connections', 'limitKB', 'checksum', 'order', 'added', 'tracks']) if (it[k] !== undefined) own[k] = it[k];
    if (it.nameFixed) own.name = it.name;
    if (e.head) this.identify(own, e.head);
    this.count(this.counters.get(id) || 0); this.counters.set(id, 0); // önceden inenler hız sayılmasın
    this.itemLimiters.get(id).setRate(own.limitKB * 1024);
    this.items.set(id, own); own.status = 'downloading'; this.track(own, e.task, () => e.job, 0);
    // Sonra indirilecekse ya da sırası gelmediyse kaldığı yerde bekler; çoktan indiyse beklemez.
    if (!e.done) { if (it.status === 'paused') this.pause(id); else if (!this.mayRun(own)) this.pause(id, 'queued'); }
    return own;
  }
  /** Bu öğe şu an sürebilir mi: aynı anda indirme sayısı ve kuyruğu izin veriyor mu? */
  mayRun(it) {
    const q = this.queue(it.queue), same = [...this.tasks.keys()].filter((id) => (this.items.get(id) || {}).queue === it.queue).length;
    return !this.quotaUntil && this.tasks.size <= this.settings.maxConcurrent && q.active && !(q.max && same > q.max);
  }

  /** Bilgisayardaki .torrent dosyasını ekler. İçeriği saklanır; özgün dosya sonradan silinse de indirme sürer. */
  async addTorrentFile(file, o = {}) {
    const st = await fs.promises.stat(file).catch((e) => { throw normalize(e); });
    const t = st.size <= MAX_FILE && readTorrent(await fs.promises.readFile(file).catch((e) => { throw normalize(e); }));
    if (!t) throw new LuError('torrent');
    await this.keepTorrent(t.infoHash, await fs.promises.readFile(file));
    return this.add({ ...o, url: toMagnetURI({ infoHash: t.infoHash, name: t.name, announce: t.announce, urlList: t.urlList }), name: t.name });
  }
  torrentFile(hash) { return path.join(this.dataDir, 'torrentler', hash + '.torrent'); }
  keepTorrent(hash, data) {
    const f = this.torrentFile(hash);
    return fs.promises.mkdir(path.dirname(f), { recursive: true }).then(() => fs.promises.writeFile(f, data)).catch(() => {});
  }

  addMany(list, common = {}) {
    const ids = [], ix = this.index(); let duplicates = 0, failed = 0;
    this.batch(() => {
      for (const o of list) {
        try { ids.push(this.add({ ...common, ...o, skipDuplicate: true }, ix)); }
        catch (e) { if (e.code === 'duplicate') duplicates++; else failed++; }
      }
    });
    return { added: ids.length, duplicates, failed, ids };
  }

  /** Sistem ayarı PAC dosyası ve VPN proxy'lerini de kapsar; adres başına sorulur. Yedeği olan proxy yanıt vermiyorsa sıradakine geçilir: kurumun proxy'si evde yoktur, tarayıcı da öyle yapar. */
  async proxyFor(url) {
    const { proxyMode, proxy } = this.settings;
    if (proxyMode === 'manual') return proxy;
    if (proxyMode === 'none' || !this.systemProxy) return '';
    const key = new URL(url).origin, hit = this.proxyCache.get(key); let list = hit && steady() - hit.at < 30000 ? hit.v : null;
    if (!list) { list = parsePac(await this.systemProxy(url).catch(() => '')); this.proxyCache.set(key, { v: list, at: steady() }); }
    for (const p of list.slice(0, -1)) if (!p || await this.alive(p)) return p;
    return list.at(-1) || '';
  }
  /** Proxy yanıt veriyor mu? Vermeyene arada arkada yeniden bakılır, indirme onu bir kezden fazla beklemez. */
  alive(proxy) {
    const c = this.proxyCache, hit = c.get(proxy); if (hit && steady() - hit.at < 30000) return hit.v;
    const v = answers(proxy).then((x) => { c.set(proxy, { v: x, at: steady() }); return x; }), known = hit && hit.v === false;
    c.set(proxy, { v: known ? false : v, at: steady() }); return known ? false : v;
  }
  async zipList(url, headers = {}) {
    const o = this.httpOptions({ headers });
    try { const p = await probe(url, o); if (!p.resumable) throw new LuError('ziplist'); return await listZip(url, p.size, o); } catch (e) { throw normalize(e); }
  }

  httpOptions(it = {}) {
    const h = it.headers || {};
    return { headers: h, proxy: this.proxy, userAgent: h['User-Agent'] || this.settings.userAgent, authFor: (x) => this.authFor(x), through: true };
  }

  async probe(raw, headers = {}, as) {
    const url = exactUrl(String(raw)) || raw;
    const kind = as === 'http' && /^https?:/i.test(url) ? as : kindOf(url);
    if (kind !== 'http') return { kind, name: '', size: -1 };
    try {
      const p = await probe(url, this.httpOptions({ headers }));
      return { kind, name: p.name, size: p.size, resumable: p.resumable, type: p.type, page: p.page, category: categorize(this.categories, { name: p.name, url, type: p.type }), half: p.resumable ? this.half(url, p) : null };
    } catch (e) { const n = normalize(e); return { kind, error: n.code, message: n.message }; }
  }
  /** Aynı adlı, aynı boyutlu, yarım kalıp duran indirme: bu adres büyük olasılıkla onun yeni bağlantısı. */
  half(url, { name, size }) {
    const last = (u) => { try { return new URL(u).pathname.split('/').pop(); } catch { return ''; } }, low = (s) => s.toLocaleLowerCase('tr');
    for (const i of this.items.values()) if (i.kind === 'http' && i.status !== 'completed' && !this.tasks.has(i.id) && i.downloaded > 0 && i.size === size && i.url !== url && (low(i.name) === low(name) || (i.nameFixed && last(url) && last(i.url) === last(url)))) return i.id;
    return null;
  }
  inspectMedia(o) { return inspect(this.ctx({}), o); }
  extract(text, html) { return extractLinks(text, html).map((url) => { const name = magnetName(url); return { url, kind: kindOf(url), ...(name ? { name } : {}) }; }); }
  expand(p) { return expandPattern(p).map(cleanUrl).filter(Boolean); }
  grab(o) {
    if (this.grabbing) this.grabbing.abort();
    const ac = (this.grabbing = new AbortController());
    return grab(o, this.httpOptions(), (p) => this.emit('grab', p), ac.signal).then((r) => ({ ...r, files: r.files.map((url) => ({ url, kind: kindOf(url) })) }), (e) => { throw normalize(e); });
  }
  stopGrab() { if (this.grabbing) this.grabbing.abort(); }

  // ── Çalıştırma ─────────────────────────────────────────
  ctx(it) {
    if (it.id && !this.itemLimiters.has(it.id)) this.itemLimiters.set(it.id, new Limiter());
    const own = it.id ? this.itemLimiters.get(it.id) : new Limiter();
    own.setRate((it.limitKB || 0) * 1024);
    return {
      connections: (i) => i.connections || (solo(i) ? 1 : this.settings.connections),
      auto: (i) => this.settings.autoConnections && !i.connections && !solo(i),
      learned: (i) => { const h = this.hostConns[hostKey(i.url)]; return h && ago(h.at) < 3 * 864e5 ? h : null; },
      learn: (i, n, cap = false) => {
        if (n) this.hostConns[hostKey(i.url)] = { n, at: Date.now(), ...(cap ? { cap } : {}) }; else delete this.hostConns[hostKey(i.url)];
        const all = Object.entries(this.hostConns); if (all.length > 300) this.hostConns = Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, 200));
        this.touch();
      },
      limiters: [this.global, own], retries: this.settings.retries, tools: this.tools,
      settings: () => this.settings, proxy: this.proxy,
      httpOptions: (i) => this.httpOptions(i), keep: () => this.touch(),
      onMeta: (i, head) => this.onMeta(i, head),
      workDir: (i) => this.workDir(i), boot: BOOT,
      subLangs: (i) => this.subLangs(i), tracks: (i) => Promise.race([this.texts(i), new Promise((r) => setTimeout(r, 10000, []).unref())]), // inmeyen altyazı biten videoyu bekletmez
      room: (dir, size, file) => this.room(dir, size, file),
      torrentFile: (hash) => this.torrentFile(hash), keepTorrent: (hash, data) => this.keepTorrent(hash, data),
      // Torrentin yazacağı dosya ya da klasör. Var olanın üstüne yazılmaz; ownPath: bu indirme oluşturdu, yarım kalırsa silinebilir.
      target: (i, name) => {
        if (!i.path) { i.path = this.settings.conflict === 'overwrite' ? path.join(i.dir, name) : this.names.claimSync(i.dir, name); i.ownPath = !fs.existsSync(i.path); this.names.hold(i.path); this.note(i, { torrent: i.path, own: i.ownPath })(); }
        return i.path;
      },
      onBytes: (i, n) => { this.counters.set(i.id, (this.counters.get(i.id) || 0) + n); if (n) this.countQuota(n); },
      useTorrents: (c) => { if (this.torrentClient !== c) { this.torrentClient = c; this.torrentRate = 0; } this.deal(); },
    };
  }

  /** Kategori: önce site kuralı, sonra dosyanın türü. Videonun dosya adı inene kadar belli değildir, istenen kalite ses mi olduğunu söyler. */
  typeOf({ kind, name, url, media }, type) {
    if (kind === 'torrent') name = 'x.torrent';
    if (kind === 'media') {
      const audio = ['mp3', 'm4a'].includes(obj(media).quality);
      if (!name || vague(name)) name = audio ? 'x.mp3' : 'x.mp4';
      type = audio ? 'audio/mpeg' : 'video/mp4';
    }
    return categorize(this.categories, { name, url, type });
  }
  /** İnen dosyanın türü kesinleşir: adından anlaşılmıyorsa içeriğine bakılır; video sayfasından yalnızca ses çıktıysa Müzik klasörüne gider. */
  async classify(it, file) {
    if (it.kind !== 'media') {
      const name = vague(it.name) ? withExt(it.name, await sniff(file).catch(() => '')) : it.name;
      if (name === it.name) return;
      it.name = name;
    }
    const cat = it.categoryFixed ? it.category : this.typeOf(it);
    if (cat === it.category) return;
    it.category = cat; if (!it.dirFixed) it.dir = this.dirFor(cat, it.url);
  }
  /** Bitmiş dosyayla yapılan işler (taşıma, ad değiştirme, arşiv açma, silme) birbirini bekler. */
  inTurn(it, f) {
    const p = Promise.resolve(this.turns.get(it.id)).then(f), done = () => { if (this.turns.get(it.id) === q) this.turns.delete(it.id); }, q = p.then(done, done);
    this.turns.set(it.id, q); return p;
  }
  /** Kategorisi değiştirilen bitmiş dosyayı yeni kategorinin klasörüne taşır, altyazısı da gider. Klasörünü kullanıcının seçtiği ya da başka yere taşıdığı dosyaya dokunulmaz. */
  async refile(it) {
    const from = it.path, dir = this.dirFor(it.category, it.url, it.finished || undefined);
    if (it.dirFixed || !from || path.dirname(from) !== it.dir || path.resolve(dir) === path.resolve(it.dir) || !(await exists(from))) return;
    let to, end; const part = it.partPath;
    try {
      await this.settling.get(it.id); await fs.promises.mkdir(dir, { recursive: true });
      to = await this.names.claim(dir, path.basename(from)); end = await this.moving(it, from, to, { category: it.category, categoryFixed: it.categoryFixed });
      await moveFile(from, to, (tmp) => { it.partPath = tmp; it.phase = 'moving'; this.note(it, { tmp })(); this.changed(it); });
      await this.moveExtras(it, from, to);
      Object.assign(it, { path: to, dir, name: path.basename(to) });
    } catch (e) { throw moveError(e); }
    finally { if (end) end(); it.partPath = part; it.phase = null; this.names.release(to); this.changed(it); }
  }
  /** Videonun yanındaki altyazı onunla birlikte taşınır ve aynı adı alır, yoksa oynatıcı bulamaz. */
  async moveExtras(it, from, to) {
    const old = from.slice(0, from.length - path.extname(from).length);
    for (const [i, f] of (it.extras || []).entries()) if (f.startsWith(old + '.')) { const x = await this.beside(to, f.slice(old.length)); await moveFile(f, x).then(() => { it.extras[i] = x; }, () => {}); this.names.release(x); }
  }

  // ── Altyazı ────────────────────────────────────────────
  /** Bu videoda istenen altyazı dilleri, önem sırasıyla. media.subs: tek dil, '' = istemiyor, yoksa ayarlardaki diller. */
  subLangs(it) {
    const s = this.settings, one = obj(it.media).subs;
    if (one === '') return [];
    return one && one !== 'auto' ? [String(one).slice(0, 60)] : s.subs ? [...new Set([s.subLang, s.subLang2])].filter(Boolean) : [];
  }
  /** Tarayıcının sayfada gördüğü altyazılardan istenen dillerdekiler. Bir kez iner, video bitene dek kayıtta durur. */
  texts(it) {
    const langs = this.subLangs(it); if (!it.tracks || !langs.length) return Promise.resolve(it.texts || []);
    if (!this.reading.has(it.id)) this.reading.set(it.id, fetchTracks(it.tracks, langs, this.httpOptions({ headers: { Referer: it.headers.Referer, 'User-Agent': it.headers['User-Agent'] } })).catch(() => []).then((list) => {
      this.reading.delete(it.id); if (list.length) { it.texts = list; delete it.tracks; this.touch(); }
      return list;
    }));
    return this.reading.get(it.id);
  }
  /** Düz video dosyasının sayfadaki altyazısı videonun yanına yazılır. Videoyu bekletmez. */
  async addTexts(it) {
    const langs = this.subLangs(it), list = langs.length ? await this.texts(it) : [], forget = () => { delete it.tracks; delete it.texts; };
    if (!langs.length || !this.items.has(it.id) || !it.path) return forget();
    await this.inTurn(it, async () => {
      if (!it.path) return; const subs = [], extras = [], files = []; // yazılırken "altyazı yok" görünmesin diye sonuç bir kerede işlenir
      for (const t of list) files.push([await this.beside(it.path, (files.length ? '.' + t.lang : '') + '.srt'), t]);
      const end = this.note(it, { texts: files.map(([f]) => f) });
      for (const [f, t] of files) { await fs.promises.writeFile(f, t.text, { flush: true }).then(() => { extras.push(f); subs.push({ lang: t.lang }); }, () => {}); this.names.release(f); }
      forget(); Object.assign(it, { subs, extras }); end();
    });
    this.changed(it);
  }
  /** Videonun yanına konacak dosyanın yolu: "Film.mp4" -> "Film.srt". Oynatıcı aynı adlı altyazıyı kendisi açar. */
  async beside(main, tail) {
    const f = main.slice(0, main.length - path.extname(main).length) + tail;
    return this.settings.conflict !== 'overwrite' && await exists(f) ? this.names.claim(path.dirname(f), path.basename(f)) : f;
  }

  /** Sunucu yanıtı gelince gerçek ad, kategori ve klasör kesinleşir. */
  async onMeta(it, head) {
    const e = this.early && this.early.it === it ? this.early : {}; e.head = head;
    this.identify(it, head);
    const made = await fs.promises.mkdir(it.dir, { recursive: true }); if (made) e.made ||= made.replace(/^\\\\\?\\/, '');
    await this.dropPart(it);
    await this.room(it.dir, it.size);
    it.partPath = await this.names.claim(it.dir, it.name, '.lupart'); this.note(it, { partPath: it.partPath })();
    this.changed(it);
  }
  identify(it, head) {
    if (!it.nameFixed) it.name = head.name;
    else if (!path.extname(it.name) && path.extname(head.name)) it.name += path.extname(head.name);
    if (!it.categoryFixed) it.category = this.typeOf(it, head.type);
    if (!it.dirFixed) it.dir = this.dirFor(it.category, it.url);
  }
  /** Diskte yer var mı? file: tek dosyanın boyu; FAT32'ye sığmayacaksa indirmeye başlanmaz. */
  async room(dir, size, file = size) {
    if (!(size > 0)) return;
    await fs.promises.mkdir(dir, { recursive: true });
    const free = await space(dir); if (free !== null && free < size) throw new LuError('space', null, { fatal: true });
    if (file >= BIG && !(await holdsBig(dir))) throw new LuError('fat', null, { fatal: true });
  }
  /** Videonun parçaları ayrı klasörde toplanır: aynı videonun iki kalitesi karışmaz, silince geriye artık kalmaz. */
  async workDir(it) {
    if (!it.partPath) { it.partPath = await this.names.claim(it.dir, it.id.slice(0, 8), '.lupart'); this.note(it, { partPath: it.partPath })(); this.changed(it); }
    await fs.promises.mkdir(it.partPath, { recursive: true });
    return it.partPath;
  }
  /** Yarım dosyayı (videoda çalışma klasörünü) siler. */
  async dropPart(it) {
    this.loose.delete(it.id);
    const p = it.partPath; if (!p) return;
    it.partPath = null;
    await fs.promises.rm(p, { force: true, recursive: true, maxRetries: 5 }).catch(() => {});
    this.names.release(p);
  }

  start(id) {
    const it = this.items.get(id);
    if (!it) return;
    if (this.quotaUntil) return this.resume(id);
    if (this.tasks.has(id)) { if (it.status === 'paused') { it.status = 'queued'; this.changed(it); } return; }
    if (it.status === 'completed') return this.redownload(id);
    this.run(it);
  }
  resume(id) {
    const it = this.items.get(id);
    // Durdurulmakta olan görev bitince sıradaki olarak kendiliğinden yeniden başlar.
    if (!it || !['paused', 'error', 'queued'].includes(it.status)) return;
    if (it.kind === 'media' && obj(it.error).code === 'fragment') it.media = { ...it.media, gaps: true }; // eksik parçaya rağmen sürdürmek istedi
    it.status = 'queued'; it.error = null; it.autoRetry = 0; it.retryAt = 0; it.behind = false;
    const q = this.queue(it.queue);
    if (!q.active && !q.schedule.on) q.active = true;
    this.changed(it); this.metaChanged(); this.pump();
  }
  pause(id, to = 'paused') {
    const it = this.items.get(id);
    if (!it || !['queued', 'downloading'].includes(it.status)) return;
    const t = this.tasks.get(id); if (t && it.onair && t.finish()) return this.changed(it); // canlı yayında duraklatmak kaydı bitirir
    it.status = to; it.speed = 0;
    if (t) t.stop();
    this.changed(it);
    if (!t) this.pump();
  }
  restart(id) { const it = this.items.get(id), t = this.tasks.get(id); if (it && t && it.status === 'downloading' && !it.onair) { it.rerun = true; t.stop(); } }
  pauseAll() { this.batch(() => { for (const i of this.items.keys()) this.pause(i); }); }
  resumeAll() { this.batch(() => { for (const i of this.items.values()) if (['paused', 'error'].includes(i.status)) this.resume(i.id); }); }

  async redownload(id) {
    const it = this.items.get(id), t = this.tasks.get(id);
    if (!it || (t && ACTIVE.has(it.status)) || this.renewing.has(id)) return;
    this.renewing.add(id);
    try { if (t) await t.finished; /* daha yeni durdurulmuş */ await this.turns.get(id); await this.dropPart(it); } finally { this.renewing.delete(id); }
    if (!this.items.has(id)) return;
    Object.assign(it, { status: 'queued', downloaded: 0, segments: [], size: -1, resumable: null, path: null, error: null, finished: 0, autoRetry: 0, retryAt: 0, extracted: null, checksumOk: null });
    delete it.subs; delete it.extras; delete it.unpackTo; this.unsure.delete(id);
    this.changed(it); this.pump();
  }

  async remove(ids, deleteFiles = false) {
    const gone = [].concat(ids).map((id) => this.items.get(id)).filter(Boolean);
    // Önce hepsi listeden çıkar ki durdurulanların yerine silinecek olanlar başlamasın.
    for (const it of gone) { this.items.delete(it.id); this.emit('removed', it.id); }
    for (const it of gone) { const t = this.tasks.get(it.id); if (t) t.stop(); }
    this.touch(); this.pump();
    for (const it of gone) {
      const t = this.tasks.get(it.id);
      if (t) await t.finished;
      await this.turns.get(it.id);
      if (it.status !== 'completed') await this.dropPart(it);
      this.itemLimiters.delete(it.id); this.counters.delete(it.id);
      const file = it.path || it.replacePath, junk = it.kind === 'torrent' && it.ownPath && it.status !== 'completed'; // yarım torrent dosyaları tamamlanmış gibi görünür
      if (file && (deleteFiles || junk)) for (const f of [file, ...(it.extras || [])]) this.emit('trash', f);
      if (it.kind === 'torrent') {
        this.names.release(it.path);
        if (it.infoHash && ![...this.items.values()].some((o) => o.infoHash === it.infoHash)) await fs.promises.rm(this.torrentFile(it.infoHash), { force: true }).catch(() => {});
      }
    }
  }
  clearCompleted() { return this.remove([...this.items.values()].filter((i) => i.status === 'completed').map((i) => i.id)); }

  update(id, p) {
    const it = this.items.get(id);
    if (!it) return;
    if (p.connections !== undefined) it.connections = p.connections ? int(p.connections, 1, 32, 0) : 0;
    if (p.limitKB !== undefined) {
      it.limitKB = p.limitKB ? int(p.limitKB, 1, 10485760, 0) : 0;
      const l = this.itemLimiters.get(id); if (l) l.setRate(it.limitKB * 1024);
      this.deal();
    }
    if (p.syncHours !== undefined) { it.syncHours = int(p.syncHours, 0, 720, 0); it.syncAt = Date.now(); }
    if (p.queue && this.queues.some((q) => q.id === p.queue)) it.queue = p.queue;
    let moved;
    if (p.category && p.category !== it.category && this.categories.some((c) => c.id === p.category)) {
      const old = it.category; it.category = p.category; it.categoryFixed = true;
      if (it.status === 'completed') moved = this.inTurn(it, () => this.refile(it)).catch((e) => { it.category = old; this.changed(it); throw e; }); // dosya açıksa taşınamaz
      else if (it.replacePath || it.phase === 'moving' || (it.kind === 'torrent' && it.path)) it.recat = true; // dosyanın yeri şimdiden belli, bitince taşınır
      else if (!it.dirFixed) it.dir = this.dirFor(it.category, it.url); // yarım dosya yerinde kalır, bitince yeni klasöre gider
    }
    if (p.mirrors) it.mirrors = mirrorList(p.mirrors);
    if (p.checksum !== undefined) it.checksum = normalizeSum(p.checksum);
    if (p.url && (p.url !== it.url || Object.keys(obj(p.headers)).length || rows(p.jar).length)) { // oturumu düşen sitede adres aynı kalır, yalnızca çerezi yenilenir
      // Süresi dolan bağlantının yenisi: inenler korunur, motor sürdürmeden önce dosyanın aynı olduğunu denetler (renewed).
      const u = this.newUrl(it, p.url);
      it.headers = this.headersFor(it, u, p.headers); if (!sameHost(it.url, u)) delete it.jar;
      if (it.kind === 'media' && rows(p.jar).length) it.jar = rows(p.jar).slice(0, 300);
      Object.assign(it, { url: u, finalUrl: null, etag: null, lastModified: null, renewed: true });
      if (this.tasks.has(id)) this.restart(id);
    }
    const t = this.tasks.get(id); if (t && t.resize) t.resize();
    this.changed(it); this.pump();
    return moved;
  }
  newUrl(it, url) {
    const u = exactUrl(String(url).trim()), kind = u && kindOf(u);
    if (!kind || (kind !== it.kind && !(['http', 'media'].includes(it.kind) && /^https?:/i.test(u)))) throw new LuError('url');
    return u;
  }
  /** İndirmenin yeni adresine gidecek başlıklar. Eski sitenin oturumu başka bir siteye gönderilmez. */
  headersFor(it, url, more) {
    const { Cookie, Authorization, ...rest } = it.headers;
    return { ...(sameHost(it.url, url) ? it.headers : rest), ...cleanHeaders(more) };
  }
  /** Yeni bağlantıdaki dosya yarım kalanın aynısı mı? Hiçbir şeyi değiştirmez (bkz. compare). Videoda ve FTP'de buna motor bakar. */
  async checkRenewal(id, url, headers) {
    const it = this.items.get(id); if (!it) throw new LuError('notfound');
    const u = this.newUrl(it, url); if (it.kind !== 'http') return { size: -1, differ: '', flat: false };
    try { return await compare(it, u, this.httpOptions({ headers: this.headersFor(it, u, headers) })); } catch (e) { throw normalize(e); }
  }
  /** Bağlantıyı değiştirip kaldığı yerden sürdürür. fresh: dosya başka, inen kısmı bırakıp baştan indir. */
  async renew(id, { url, headers, jar, tracks, fresh }) {
    const it = this.items.get(id), t = this.tasks.get(id); if (!it || it.status === 'completed' || (t && it.onair)) throw new LuError('notfound'); // canlı yayın kaydında yenilenecek yarım dosya yok
    this.newUrl(it, url); // geçersizse hiçbir şeye dokunmadan
    if (fresh && t) { this.pause(id); await t.finished; }
    this.update(id, { url, headers, jar });
    if (cleanTracks(tracks).length && !it.texts) { it.tracks = cleanTracks(tracks); this.texts(it); }
    if (fresh) await this.redownload(id); else this.resume(id);
  }
  async rename(id, name) {
    const it = this.items.get(id), t = this.tasks.get(id); const n = sanitizeName(name);
    if (t && it.phase === 'moving') await t.finished; // başka diske taşınırken adı belli olmuştur, bitince değişir
    if (it && n) return this.inTurn(it, () => this.renameNow(it, n));
  }
  async renameNow(it, n) {
    if (it.path) {
      const to = path.join(path.dirname(it.path), n);
      if (to !== it.path) {
        const caseOnly = to.toUpperCase() === it.path.toUpperCase();
        if (!caseOnly && (this.names.has(to) || fs.existsSync(to))) throw new LuError('exists'); // has: bitmekte olan bir indirme bu adı almış, dosyası daha yazılmamış
        this.names.hold(to); let end;
        try { end = await this.moving(it, it.path, to, { nameFixed: true }); await moveFile(it.path, to); await this.moveExtras(it, it.path, to); it.path = to; it.name = n; } catch (e) { throw moveError(e); } finally { if (end) end(); this.names.release(to); }
      }
    }
    it.name = n; it.nameFixed = true; this.changed(it);
  }
  move(ids, dir) {
    const list = [...this.items.values()].sort((a, b) => a.order - b.order), set = new Set(ids);
    const sel = list.filter((i) => set.has(i.id)), rest = list.filter((i) => !set.has(i.id));
    let out;
    if (dir === 'top') out = [...sel, ...rest];
    else if (dir === 'bottom') out = [...rest, ...sel];
    else {
      out = list.slice();
      const idx = dir === 'up' ? out.map((_, i) => i) : out.map((_, i) => out.length - 1 - i);
      const s = dir === 'up' ? -1 : 1;
      for (const i of idx) if (set.has(out[i].id) && out[i + s] && !set.has(out[i + s].id)) [out[i], out[i + s]] = [out[i + s], out[i]];
    }
    out.forEach((i, n) => { if (i.order !== n + 1) { i.order = n + 1; this.emit('change', i.id); } });
    this.touch();
  }

  // ── Kuyruklar ──────────────────────────────────────────
  queue(id) { return this.queues.find((q) => q.id === id) || this.queues[0]; }
  setQueue(q) {
    const clean = cleanQueue(q);
    const i = this.queues.findIndex((x) => x.id === clean.id);
    if (i >= 0) this.queues[i] = clean; else this.queues.push(clean);
    this.windows.delete(clean.id);
    this.clock(); this.pump(); this.touch(); this.emit('meta');
    return clean.id;
  }
  setQueueActive(id, on) {
    const q = this.queue(id); q.active = on;
    if (!on) for (const i of this.items.values()) if (i.queue === q.id && i.status === 'downloading') this.pause(i.id, 'queued');
    this.pump(); this.touch(); this.emit('meta');
  }
  removeQueue(id) {
    if (id === 'main') return;
    this.queues = this.queues.filter((q) => q.id !== id);
    for (const i of this.items.values()) if (i.queue === id) { i.queue = 'main'; this.changed(i); }
    this.touch(); this.emit('meta'); this.pump();
  }

  /** Zamanlama yalnızca pencere sınırında devreye girer; arada elle yapılan değişikliği bozmaz. */
  clock(d = new Date()) {
    this.applyLimit(); this.checkSync();
    this.pump(); // kota süresi ya da yeniden deneme zamanı dolmuş olabilir
    const now = d.getHours() * 60 + d.getMinutes();
    for (const q of this.queues) {
      if (!q.schedule.on) continue;
      const a = hhmm(q.schedule.from), b = hhmm(q.schedule.to);
      // Gece yarısını aşan pencere, başladığı güne aittir.
      const day = a >= b && now < b ? (d.getDay() + 6) % 7 : d.getDay();
      const inside = inWindow(now, a, b) && q.schedule.days.includes(day);
      if (this.windows.get(q.id) !== inside) { this.windows.set(q.id, inside); if (q.active !== inside) this.setQueueActive(q.id, inside); }
    }
  }

  // ── Kota: belirli sürede en fazla bu kadar veri ─────────
  get quotaUntil() {
    const { on, mb, hours } = this.settings.quota, end = this.quotaUse.start + hours * 36e5;
    return on && this.quotaUse.bytes >= mb * 1048576 && ago(this.quotaUse.start) < hours * 36e5 ? end : 0;
  }
  /** İnen baytları günün toplamına ekler. */
  count(n) {
    const d = new Date(), k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    this.stats.days[k] = (this.stats.days[k] || 0) + n; this.stats.total += n;
    const keys = Object.keys(this.stats.days); if (keys.length > 400) delete this.stats.days[keys.sort()[0]];
  }
  countQuota(n) {
    const { on, hours } = this.settings.quota; if (!on) return;
    if (ago(this.quotaUse.start) >= hours * 36e5) this.quotaUse = { start: Date.now(), bytes: 0 };
    this.quotaUse.bytes += n;
    if (!this.quotaUntil) return;
    this.dropEarly(); for (const id of [...this.tasks.keys()]) this.pause(id, 'queued');
    this.emit('meta'); this.touch();
  }

  // ── Eşitleme: sunucuda değişen dosyayı yeniden indir ────
  async checkSync(now = Date.now()) {
    if (this.syncing || this.closing) return;
    this.syncing = true;
    try {
      for (const it of [...this.items.values()]) {
        if (!it.syncHours || it.kind !== 'http' || it.status !== 'completed' || ago(it.syncAt, now) < it.syncHours * 36e5) continue;
        it.syncAt = now; this.touch();
        const h = await probe(it.url, this.httpOptions(it)).catch(() => null);
        if (!h || !this.items.has(it.id) || it.status !== 'completed') continue;
        if ((isPage(h.type) && !isPage(it.type)) || apology(it, h)) continue; // giriş sayfası ya da hata yazısı gelmiş, eldeki dosyayı bozma
        const changed = it.etag && h.etag ? it.etag !== h.etag : it.lastModified && h.lastModified ? it.lastModified !== h.lastModified : h.size >= 0 && h.size !== it.size;
        if (changed) { await this.turns.get(it.id); it.replacePath = it.path; await this.redownload(it.id); }
      }
      for (const p of [...this.projects]) if (p.every && ago(p.last, now) >= p.every * 36e5) await this.runProject(p.id, now).catch(() => {});
    } finally { this.syncing = false; }
  }

  // ── Kayıtlı site taramaları ─────────────────────────────
  saveProject(o) {
    const u = cleanUrl(String(o.url || '')); if (!u || !/^https?:/.test(u)) throw new LuError('url');
    const p = { id: crypto.randomUUID(), url: u, depth: int(o.depth, 0, 3, 0), filter: String(o.filter || '').slice(0, 200), every: int(o.every, 1, 720, 24), last: 0, seen: [], found: 0 };
    this.projects.push(p); this.touch(); this.emit('meta');
    return p.id;
  }
  removeProject(id) { this.projects = this.projects.filter((p) => p.id !== id); this.touch(); this.emit('meta'); }
  async runProject(id, now = Date.now()) {
    const p = this.projects.find((x) => x.id === id); if (!p) return null;
    p.last = now; this.touch();
    let r; try { r = await grab(p, this.httpOptions()); p.error = null; } catch (e) { const err = normalize(e); p.error = { code: err.code, status: err.status, message: err.message }; this.emit('meta'); throw err; }
    const w = p.filter.toLowerCase().split(/[\s,]+/).filter(Boolean), seen = new Set(p.seen);
    const fresh = r.files.filter((u) => !seen.has(u) && kindOf(u) !== 'media' && (!w.length || w.some((x) => u.toLowerCase().includes(x))));
    const res = this.addMany(fresh.map((url) => ({ url, headers: { Referer: p.url } })));
    p.seen = [...p.seen, ...fresh].slice(-20000); p.found += res.added; this.touch(); this.emit('meta');
    return res;
  }

  pump() {
    if (this.held || this.closing || this.quotaUntil) return;
    let running = this.tasks.size;
    if (running >= this.settings.maxConcurrent) return;
    const per = new Map(), now = steady(), waiting = [];
    for (const id of this.tasks.keys()) { const i = this.items.get(id); if (i) per.set(i.queue, (per.get(i.queue) || 0) + 1); }
    for (const i of this.items.values()) if (i.status === 'queued' && !this.tasks.has(i.id) && (i.behind || !(i.retryAt > now))) waiting.push(i);
    waiting.sort((a, b) => a.order - b.order);
    for (const it of waiting) {
      if (running >= this.settings.maxConcurrent) break;
      const q = this.queue(it.queue);
      if (!q.active || (q.max && (per.get(q.id) || 0) >= q.max)) continue;
      if (it.behind && this.sharing(it)) { if (it.retryAt > now) continue; it.behind = false; }
      per.set(q.id, (per.get(q.id) || 0) + 1); running++;
      this.run(it);
    }
  }
  refill() { for (const t of this.tasks.values()) if (t.resize) t.resize(); }

  run(it) {
    if (this.renewing.has(it.id)) return; // yarım dosyası siliniyor; bitince sıraya kendi girer
    if (!it.autoRetry) this.fresh = steady();
    it.status = 'downloading'; it.error = null; it.retryAt = 0; it.rerun = false;
    const task = new TASKS[it.kind](it, this.ctx(it));
    if (task.written) { task.safe = this.loose.get(it.id) || { segments: it.segments.map((g) => ({ ...g })), downloaded: it.downloaded }; this.loose.delete(it.id); }
    this.track(it, task, () => task.run(), it.downloaded);
  }
  /** Süren görevi izler; bitince dosyayı yerine koyar ya da hatayı ele alır. */
  track(it, task, job, from) {
    this.tasks.set(it.id, task); this.deal();
    this.changed(it);
    task.finished = job().then(() => this.complete(it, task).catch(async (e) => { await this.firm(it, task); throw e; })).then(() => null, (e) => e || new LuError('unknown')).then(async (e) => {
      if (e && ['space', 'disk', 'media'].includes(normalize(e).code)) e = await this.why(it, normalize(e));
      this.tasks.delete(it.id); this.rates.delete(it.id); this.deal();
      this.left += this.counters.get(it.id) || 0; this.counters.set(it.id, 0);
      it.speed = 0; it.phase = null;
      const here = this.items.has(it.id); // indirme sürerken listeden silinmiş olabilir
      if (here) { if (e) this.failed(it, normalize(e), it.downloaded > from); this.changed(it); }
      if (this.closing) return;
      this.pump();
      // Kullanıcının durdurduğu ya da sildiği indirme "hepsi bitti" sayılmaz; bilgisayarı kapatma buna bağlı.
      if (here && ['completed', 'error'].includes(it.status)) this.rest();
    });
  }

  /** Diske yazılamamasının asıl nedeni: disk takılı değil ya da boyu baştan bilinmeyen dosya FAT32'nin 4 GB sınırına geldi. */
  async why(it, e) {
    const out = e.code !== 'space' && (await unplugged(it.partPath || path.join(it.dir, 'x')));
    if (it.mark && (out || e.code === 'disk')) it.mark.boot = 0; // videonun yalnızca diske işlendiği kesin olan bölümü kalır (bkz. MediaTask.repair)
    if (out) return new LuError('unplugged', e.message, { fatal: true });
    return Math.max(it.size, it.downloaded) > BIG - 2 ** 24 && !(await holdsBig(it.dir)) ? new LuError('fat', e.message, { fatal: true }) : e;
  }
  /** Bağlantı dosya değil web sayfası çıktı: içindeki video indirilmek üzere sıraya girer. */
  toVideo(it) {
    Object.assign(it, { kind: 'media', media: { quality: it.orVideo }, name: it.url, status: 'queued' }); delete it.orVideo;
    if (!it.categoryFixed) it.category = this.typeOf({ ...it, name: '' });
    if (!it.dirFixed) it.dir = this.dirFor(it.category, it.url);
  }
  /** Giderek uzayan aralıklarla yeniden denenmek üzere sıraya koyar. */
  later(it) {
    const wait = Math.min(120, 15 * ++it.autoRetry) * 1000;
    it.status = 'queued'; it.retryAt = steady() + wait;
    setTimeout(() => this.pump(), wait + 50).unref();
  }
  /**
   * Sunucu mu yanıt vermiyor, internet mi yok? Bir indirme üst üste bağlanamayınca bilinen adreslere bakılır. Hiçbiri yoksa indirmelerden vazgeçilmez; internet gelene
   * dek yoklanır, gelince hepsi beklemeden ve deneme hakları dolu olarak sürer. Başka bir indirme akıyorsa internet vardır, yanıt vermeyen o sitedir.
   */
  look() {
    if (this.looking || !Manager.PROBE.length) return;
    const there = (u) => request(u, { ...this.httpOptions(), timeout: 15000 }).then(({ res }) => { res.destroy(); }, (e) => { if (NET.includes(normalize(e).code)) throw e; });
    const ask = async () => {
      const on = await Promise.any(Manager.PROBE.map(there)).then(() => true, () => false);
      this.looked = steady(); if (this.closing) return;
      const list = [...this.items.values()].filter((i) => i.autoRetry && ['queued', 'downloading'].includes(i.status)), off = !on && this.speed < 1 && !!list.length;
      if (off) setTimeout(ask, Manager.LOOK).unref(); else this.looking = false;
      if (off === this.offline) return;
      this.offline = off; this.emit('meta');
      if (!off) for (const i of list) { i.autoRetry = 0; if (i.retryAt && NET.includes(obj(i.error).code)) i.retryAt = 0; this.changed(i); }
      if (!off) this.pump();
    };
    this.looking = true; setTimeout(ask, Math.max(0, this.looked + Manager.LOOK - steady())).unref();
  }
  /** Aynı siteden süren başka indirme var mı? Dosya siteleri indirmeyi numaralı sunuculara dağıttığı için geldiği sayfanın sitesine de bakılır. */
  sharing(it) {
    const from = (i) => hostKey(obj(i.headers).Referer), host = hostKey(it.url), page = from(it), e = this.early;
    return [...[...this.tasks.keys()].map((id) => this.items.get(id)), e && !e.done && !e.failed && e.it].some((o) => o && o !== it && o.kind === it.kind && (hostKey(o.url) === host || (page && from(o) === page)));
  }
  failed(it, err, grew) {
    const again = it.rerun && it.status === 'downloading';
    it.rerun = false;
    if (again) { it.status = 'queued'; return; } // ayarı değişti, yenisiyle baştan al
    if (err.code === 'aborted') { if (ACTIVE.has(it.status)) it.status = 'paused'; return; } // durum zaten duraklatıldı ya da sıraya alındı
    if (err.code === 'page') return this.toVideo(it);
    it.error = { code: err.code, message: err.message, status: err.status };
    // Aynı siteden başka indirme sürerken gelen ret çoğunlukla "aynı anda tek indirme" sınırıdır: öteki bitince bir daha denenir, yine olmazsa hata sayılır.
    const no = it.kind === 'ftp' ? err.code === 'auth' || (err.code === 'ftp' && !err.fatal) : err.code === 'webpage' || (err.code === 'http' && REFUSED.includes(err.status));
    it.behind = no && this.sharing(it);
    if (it.behind) return this.later(it); // ötekinin bitmesini beklerken arada yine yoklanır
    // Geçici kesinti: aralıklarla kendiliğinden yeniden dene. İlerleyen indirmeden kolay vazgeçme.
    const kept = it.resumable && it.downloaded > 0;
    if (kept && grew) it.autoRetry = 0;
    const net = NET.includes(err.code); if (net && it.autoRetry > 2) this.look(); // vazgeçme sırası gelmeden internetin olup olmadığı bilinsin
    if ((net || err.code === 'incomplete' || (err.code === 'http' && !err.fatal && kept)) && (it.autoRetry < (kept ? 20 : 5) || (net && this.offline))) return this.later(it);
    it.status = 'error';
    this.tell('failed', it);
  }

  /** İnen dosya yerine konamadı: yarım dosyası diske işlenir. İşlenemiyorsa (disk çekilmiş) ilerleme kesin bilinen yere döner. */
  async firm(it, task) {
    const part = it.partPath; if (!part || !task.written || !this.items.has(it.id)) return;
    await this.settle(part).catch(async (e) => { if (await lost(e, part)) Object.assign(it, { segments: [], downloaded: 0, ...task.safe }); });
  }
  async complete(it, task) {
    if (!this.items.has(it.id)) throw new LuError('aborted');
    if (it.checksum && it.kind !== 'media' && it.kind !== 'torrent') {
      it.status = 'verifying'; this.changed(it);
      const h = crypto.createHash(it.checksum.algo);
      for await (const c of fs.createReadStream(it.partPath, { highWaterMark: 1 << 20 })) h.update(c);
      it.checksumOk = h.digest('hex') === it.checksum.value;
      if (!it.checksumOk) {
        await this.dropPart(it);
        Object.assign(it, { segments: [], downloaded: 0, resumable: null });
        throw new LuError('checksum', null, { fatal: true });
      }
    }
    const end = it.partPath ? await this.place(it, task.outputs, task.safe) : this.names.release(it.path), raw = it.partPath; if (it.kind === 'torrent') this.land(it, task.padded ? null : {});
    delete it.onair; // kayıt yerine konmadan silinmez: taşınırken uygulama kapanırsa açılışta yeniden çevrilir
    if (it.recat) { delete it.recat; await this.refile(it).catch(() => {}); }
    const zip = this.zipped(it); it.phase = zip ? 'extracting' : null; if (zip) this.aside(it);
    if (task.broke) this.follow({ url: it.url, headers: { ...it.headers }, jar: it.jar, media: it.media, queue: it.queue, again: true, ...(it.nameFixed ? { name: it.name, keepName: true } : {}), ...(it.categoryFixed ? { category: it.category } : {}), ...(it.dirFixed ? { dir: it.dir } : {}) });
    this.finish(it); if (end) end();
    if (raw) { this.save(); await this.dropPart(it); } // canlı yayın bir daha inmez: ham kaydı, dosyası da bittiği de diske işlenmeden silinmez
    if (it.kind === 'http' && (it.tracks || it.texts)) this.addTexts(it).catch(() => {}); else { delete it.tracks; delete it.texts; }
    if (zip) await this.inTurn(it, () => this.unpack(it));
    this.tell('done', it);
  }
  zipped(it) { return !!this.settings.extractZip && !!it.path && extOf(it.path) === 'zip'; }
  /** Arşivin açılacağı klasör baştan belirlenir; "tamamlandı" ile birlikte kayda geçer ki arada kapanınca açılmadan kalmasın. */
  aside(it) { try { if (!it.unpackTo || path.dirname(it.unpackTo) !== it.dir) it.unpackTo = this.names.claimSync(it.dir, path.basename(it.path, path.extname(it.path))); this.note(it, { unpackTo: it.unpackTo })(); } catch {} }
  /** Dosyası yerine konan indirme bitmiştir. */
  finish(it, at = Date.now()) {
    Object.assign(it, { status: 'completed', finished: at, segments: [], finalUrl: null, syncAt: at, error: null, autoRetry: 0, behind: false });
    if (!this.unsure.has(it.id)) this.sure(it);
    this.stats.count++; const c = (this.stats.cats[it.category] ||= { n: 0, b: 0 }); c.n++; c.b += Math.max(0, it.size);
  }

  /** Biten dosyanın diske işlendiği kesin: çereziyle kimlik bilgisine artık gerek yok. */
  sure(it) { this.unsure.delete(it.id); if (it.status !== 'completed') return; for (const k of ['Cookie', 'Authorization']) delete it.headers[k]; delete it.jar; this.touch(); }

  /** İnecek bir şey kalmadıysa haber verir. Bilgisayarı kapatma buna bağlı: bu gece kendiliğinden başlayacak kuyruk varken bitmiş sayılmaz. */
  rest() { if (!this.closing && !this.chasing && !this.tasks.size && ![...this.items.values()].some((i) => i.status === 'queued' && (this.queue(i.queue).active || this.soon(this.queue(i.queue))))) this.emit('idle'); }
  /** Zamanlanmış kuyruk 12 saat içinde başlayacak mı? */
  soon({ schedule: s }, d = new Date()) { return s.on && [0, 1].some((k) => { const wait = hhmm(s.from) + k * 1440 - d.getHours() * 60 - d.getMinutes(); return wait > 0 && wait <= 720 && s.days.includes((d.getDay() + k) % 7); }); }

  /**
   * Bilgisayar şimdi uyursa aksayacak iş var mı? İnen, yeniden denenecek (veri kesileli en çok bir saat), prizdeyken de kotanın yenilenmesini
   * ya da 12 saat içindeki başlangıç saatini bekleyen indirme.
   */
  needed(battery) {
    if (this.tasks.size || this.chasing) return true;
    const quota = this.quotaUntil, near = quota ? !battery && quota - Date.now() < 432e5 : steady() - this.fresh < 36e5;
    return [...this.items.values()].some((i) => { if (i.status !== 'queued') return false; const q = this.queue(i.queue); return q.active ? near : !battery && this.soon(q); });
  }

  /** Canlı yayının bağlantısı koptu. O ana kadarki kayıt dosya oldu; yayın sürüyorsa kalanı yeni bir kayda alınır. */
  async follow(o) {
    this.chasing++; // bu sırada "hepsi bitti" sayılmaz, bilgisayar kapanmasın
    for (let wait = 5000, v = null; !v && wait < 2e5 && !this.closing; wait *= 2) {
      v = await this.inspectMedia(o).catch((e) => (e.fatal ? {} : null)); if (this.closing) return;
      if (v && v.live) { try { this.add({ ...o, kind: 'media' }); } catch {} } else if (!v) await new Promise((r) => setTimeout(r, wait).unref());
    }
    this.chasing--; this.rest();
  }

  /** Çıkanları işletim sisteminin diske yazması için bir dakika tanır: unpackTo o zamana dek durur, elektrik kesilirse arşiv yine açılır. */
  rested(it) {
    const to = it.unpackTo, left = 60000 - ago(it.unpackedAt), done = () => { if (it.unpackTo === to && it.extracted === to) { delete it.unpackTo; delete it.unpackedAt; this.touch(); } };
    if (left > 0) setTimeout(done, left).unref(); else done();
  }
  /** Arşivi yanındaki klasöre açar. unpackTo kayıtta durur: uygulama bu sırada kapanırsa açılışta aynı klasöre baştan açılır. */
  async unpack(it) {
    it.phase = 'extracting'; this.changed(it);
    try {
      const to = it.unpackTo; await unzip(it.path, to, () => this.closing || !this.items.has(it.id)); it.extracted = to; it.unpackedAt = Date.now(); this.rested(it);
    } catch { if (this.closing) return; it.extracted = false; } finally { if (it.unpackTo) this.names.release(it.unpackTo); it.phase = null; }
    if (!it.extracted) delete it.unpackTo; this.changed(it);
  }

  /** İnen dosyayı kalıcı adına taşır. outputs: çalışma klasöründeki dosyalar; ilki asıl dosya, ötekiler altyazılar ({ file, tail }). */
  async place(it, outputs, safe) {
    const part = it.partPath, main = outputs ? outputs[0] : part, live = outputs && it.onair; if (live) await this.settle(main).catch(() => {}); // bir daha inmez: yerine sağlam konur, açılışta hep güvenilir
    await this.classify(it, main); await fs.promises.mkdir(it.dir, { recursive: true });
    const replace = it.replacePath && ![...this.items.values()].some((o) => o !== it && o.path === it.replacePath) ? it.replacePath : null;
    const to = replace || (this.settings.conflict === 'overwrite' ? path.join(it.dir, it.name) : await this.names.claim(it.dir, it.name));
    this.names.hold(to); const rest = []; let end, copied;
    try {
      for (const { file, tail } of (outputs || []).slice(1)) rest.push([file, await this.beside(to, tail)]);
      end = await this.moving(it, main, to, { category: it.category, checksumOk: it.checksumOk, etag: it.etag, lastModified: it.lastModified }, rest);
      await moveFile(main, to, (tmp) => { it.phase = 'moving'; copied = this.note(it, { tmp }); this.changed(it); });
      if (rest.length) it.extras = [];
      for (const [file, f] of rest) await moveFile(file, f).then(() => it.extras.push(f), () => {});
    } catch (e) { if (end) end(); throw e; } finally { if (copied) copied(); for (const p of [to, ...rest.map(([, f]) => f)]) this.names.release(p); it.phase = null; }
    it.path = to; it.dir = path.dirname(to); it.name = path.basename(to); it.replacePath = null;
    if (outputs) { if (!live) await this.dropPart(it); } else { it.partPath = null; this.names.release(part); } // canlı yayının ham kaydını complete siler
    if (it.kind !== 'http') await markWeb(to); // HTTP indirmesi baştan işaretlenir
    this.land(it, live ? null : outputs ? {} : { from: part, ...(safe || {}), over: !!replace }); return end;
  }
  /** Biten dosyayı arka planda diske işler. was: o bitmeden elektrik kesilirse dönülecek yer; kayıtta durduğu sürece dosyaya güvenilmez. */
  land(it, was) {
    if (was) this.unsure.set(it.id, was); const at = it.path; // bu sırada yeniden indirilirse öğenin yolu boşalır
    const s = Promise.all([this.settle(at, it.kind === 'http' && it.size >= sparse.min), ...(it.extras || []).map((f) => this.settle(f))]).then(() => false, (e) => lost(e, at)).then((torn) => { if (this.settling.get(it.id) === s) { this.settling.delete(it.id); if (torn) this.torn(it); else this.sure(it); } });
    this.settling.set(it.id, s);
  }
  /** Biten dosya diske işlenemeden disk çekildi: sağlam sayılmaz, sürdürülünce aynı yere baştan iner. */
  torn(it) {
    this.unsure.delete(it.id); if (it.status !== 'completed' || !this.items.has(it.id)) return;
    this.uncount(it); Object.assign(it, { status: 'error', error: { code: 'unplugged' }, finished: 0, extracted: null, checksumOk: null });
    if (it.kind !== 'torrent') Object.assign(it, { path: null, segments: [], downloaded: 0, replacePath: it.path });
    this.tell('failed', it); this.changed(it);
  }
  /** Seyrek işareti de burada kalkar. */
  async settle(file, marked) {
    await flush(file);
    if (marked && sparse.on && sparse.known(file)) await sparse.clear(file);
  }
  /** Diske işlenen dosya o sırada bizde yazmaya açıktır; Windows böyle bir programı çalıştırmaz. Açmadan önce beklenir. */
  settled(id) { const it = this.items.get(id); return it && it.kind === 'torrent' && (it.files || []).length > 1 ? undefined : this.settling.get(id); }

  // ── Ölçüm ──────────────────────────────────────────────
  sample() {
    const now = steady(), dt = Math.max(0.1, (now - (this.lastSample || now - 500)) / 1000);
    this.lastSample = now;
    let sum = this.left; this.left = 0;
    for (const [id] of this.tasks) {
      const it = this.items.get(id); if (!it) continue;
      const n = this.counters.get(id) || 0; this.counters.set(id, 0); sum += n;
      const inst = n / dt;
      it.speed = it.speed ? it.speed * 0.7 + inst * 0.3 : inst; this.rates.set(id, Math.max(inst, it.speed));
      if (it.speed < 1) it.speed = 0;
      this.emit('change', id);
    }
    if (this.cap) this.deal();
    if (sum) { this.count(sum); this.fresh = now; }
    this.speed = this.tasks.size ? this.speed * 0.6 + (sum / dt) * 0.4 : 0;
    this.history.push(sum / dt); this.history.shift();
    if (this.tasks.size && !this.persisting && now - (this.lastSave || 0) > 5000) this.persist();
    this.sync(now);
  }

  exportList() { return [...this.items.values()].sort((a, b) => a.order - b.order).map((i) => i.url).join('\r\n'); }

  async close() {
    this.closing = true;
    this.timers.forEach(clearInterval);
    const waits = [this.dropEarly(), ...this.settling.values()];
    for (const [id, t] of this.tasks) { const it = this.items.get(id); if (it && ACTIVE.has(it.status)) it.status = 'queued'; t.stop(); waits.push(t.finished); }
    await Promise.race([Promise.allSettled(waits), new Promise((r) => setTimeout(r, 4000))]); // biri hata verse de kayıt yazılır
    this.save(); const log = this.log; this.log = null;
    try { if (log !== undefined) fs.closeSync(log); if (!this.notes.size) fs.rmSync(this.file + '.yer', { force: true }); } catch {} // bitmemiş taşıma varsa açılışta bakılır
    await Promise.race([shutdownTorrents(), new Promise((r) => setTimeout(r, 1500))]);
  }
}

const stem = (p) => String(p || '').slice(0, String(p || '').length - path.extname(String(p || '')).length);
/** Windows'ta başka programda açık olan dosya taşınamaz, adı da değişmez. */
const moveError = (e) => (['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? new LuError('inuse', e.message) : normalize(e));
function normalizeSum(s) {
  if (!s) return null;
  if (typeof s === 'object') return s.algo ? s : null;
  const v = String(s).trim().toLowerCase().replace(/^(md5|sha-?1|sha-?256|sha-?512)[:\s]+/, '');
  const algo = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' }[v.length];
  if (!algo || !/^[0-9a-f]+$/.test(v)) throw new LuError('checksumFormat');
  return { algo, value: v };
}

Manager.PROBE = []; Manager.LOOK = 10000; // bkz. look(); adresleri uygulama verir
module.exports = { Manager, DEFAULT_SETTINGS };
