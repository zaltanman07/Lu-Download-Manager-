'use strict';
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

class LuError extends Error {
  /** @param {string} code Arayüzde çevrilen hata kodu */
  constructor(code, message, opts = {}) {
    super(message || code);
    this.code = code;
    this.fatal = !!opts.fatal;
    this.status = opts.status;
    this.retryAfter = opts.retryAfter;
    this.refused = !!opts.refused; // sunucu ek bağlantı istemiyor
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new LuError('aborted'));
    const onAbort = () => { clearTimeout(t); reject(new LuError('aborted')); };
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Şu an (ms). Date.now() bilgisayarın saati düzeltilince geriye ya da ileriye sıçrar, bu sıçramaz; süre ölçen her yer bunu kullanır. */
const steady = () => performance.timeOrigin + performance.now();

/** Hız sınırlayıcı. rate = bayt/sn, 0 = sınırsız. */
class Limiter {
  constructor(rate = 0) { this.rate = 0; this.base = this.tail = 0; this.at = steady(); this.line = new Set(); this.setRate(rate); } // line: sırasını bekleyenler
  /** Bugüne kadar geçmesine izin verilen bayt. */
  allowed() { return this.base + ((steady() - this.at) / 1000) * this.rate; }
  /** Sınır sık sık değişebilir (bkz. manager.js, deal): bekleyenler sırasını korur, hepsi birden salınmaz. */
  setRate(rate) {
    this.base = this.allowed(); this.at = steady();
    this.rate = Math.max(0, Number(rate) || 0); if (!this.rate) { this.tail = this.base; this.line.clear(); }
  }
  /** Bekletmeden: sınır şu an için dolduysa true. */
  full() { return !!this.rate && this.tail > this.allowed(); }
  spend(bytes) { return (this.tail = Math.max(this.tail, this.allowed() - this.rate / 10) + bytes); }
  async take(bytes, signal) {
    if (!this.rate) return;
    const me = { end: this.spend(bytes) }; this.line.add(me);
    try {
      // Kısa dilimlerle bekle ki sınır kaldırıldığında indirme hemen hızlansın.
      for (let left; this.line.has(me) && (left = ((me.end - this.allowed()) / this.rate) * 1000) > 4; ) await sleep(Math.min(left, 250), signal);
    } catch (e) {
      // Durdurulanın ayırdığı pay geri verilir; yoksa düşük sınırda arkadan gelenler hiç inmeyecek veriyi bekler.
      if (this.line.has(me)) { this.tail -= bytes; for (const x of this.line) if (x.end > me.end) x.end -= bytes; }
      throw e;
    } finally { this.line.delete(me); }
  }
}

const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[\d¹²³]|lpt[\d¹²³]) *(\..*)?$/i;

/** Sondaki işaretleri atar. /[. ]+$/ gibi bir ifade uzun nokta dizilerinde karesel yavaşlar; kötü niyetli bir ad uygulamayı dondurabilir. */
function trimEnd(s, chars) { let n = s.length; while (n && chars.includes(s[n - 1])) n--; return s.slice(0, n); }

/** Adı ve uzantıyı ayırır. "x.tar.gz" bütün kalır; "Dr. Kim vs. Hyde" gibi cümle parçaları uzantı sayılmaz. */
function splitExt(name) {
  const m = /^(.+?)((?:\.tar)?\.[\p{L}\p{N}_~-]{1,16})$/iu.exec(name);
  return m ? [m[1], m[2]] : [name, ''];
}

/** Adı bayt sınırına sığdırır; uzantı korunur, emoji ortasından bölünmez. */
function fitName(name, max) {
  if (Buffer.byteLength(name) <= max) return name;
  const [base, ext] = splitExt(name), room = Math.max(8, max - Buffer.byteLength(ext));
  let out = '', size = 0;
  for (const ch of base) { size += Buffer.byteLength(ch); if (size > room) break; out += ch; }
  return trimEnd(out, '. ') + ext;
}

function sanitizeName(name) {
  let n = String(name || '');
  if (n.length > 2000) n = n.slice(0, 1500) + n.slice(-60); // uzantı sonda kalsın
  n = trimEnd(n.toWellFormed()
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim(), '. ');
  if (!n || /^\.+$/.test(n)) n = 'indirme';
  if (RESERVED.test(n)) n = '_' + n;
  // Dosya sistemleri 255 bayt ile sınırlı; ".lupart" ve " (n)" için pay bırak.
  return fitName(n, 220);
}

function exists(p) {
  return fs.promises.lstat(p).then(() => true, () => false);
}

/** Yarım dosyanın boyu; silinmişse -1. Diski çıkarılmış ya da okunamıyorsa hata: inen kısım silinmiş sanılıp baştan indirilmesin. */
async function partSize(file) {
  try { return (await fs.promises.stat(file)).size; }
  catch (e) { if (e.code !== 'ENOENT' || !(await exists(path.parse(file).root))) throw new LuError('disk', e.message, { fatal: true }); return -1; }
}

/**
 * Boş ad dağıtır: dosya.zip, dosya (2).zip, ... Verilen ad bırakılana kadar başkasına verilmez;
 * yoksa aynı anda başlayan ya da biten iki indirme birbirinin üstüne yazar.
 */
class Names {
  constructor() { this.held = new Set(); }
  // Windows ve macOS büyük/küçük harf ayırmaz.
  key(p) { return path.resolve(p).toUpperCase(); }
  hold(p) { if (p) this.held.add(this.key(p)); }
  release(p) { if (p) this.held.delete(this.key(p)); }
  has(p) { return this.held.has(this.key(p)); }
  * candidates(dir, name, suffix) {
    if (process.platform === 'win32') name = fitName(name, Math.max(40, 240 - dir.length)); // eski programlar 260 karakterden uzun yolu açamaz
    const [base, ext] = splitExt(name);
    for (let i = 1; i < 10000; i++) {
      const p = path.join(dir, (i === 1 ? name : `${base} (${i})${ext}`) + suffix);
      if (!this.has(p)) yield p;
    }
    throw new LuError('disk', 'boş ad bulunamadı', { fatal: true });
  }
  async claim(dir, name, suffix = '') {
    for (const p of this.candidates(dir, name, suffix)) { this.hold(p); if (!(await exists(p))) return p; this.release(p); }
  }
  claimSync(dir, name) {
    for (const p of this.candidates(dir, name, '')) if (!fs.existsSync(p)) { this.hold(p); return p; }
  }
}

/** Dosyayı, klasörse içindekilerin hepsini diske işler: dönünce elektrik kesilse de yerindedir. */
async function flush(p) {
  const one = async (f) => { const h = await fs.promises.open(f, 'r+'); try { await h.datasync(); } finally { await h.close(); } };
  try { return await one(p); } catch (e) { if (!(await fs.promises.stat(p)).isDirectory()) throw e; }
  for (const f of await fs.promises.readdir(p, { recursive: true, withFileTypes: true })) if (f.isFile()) await one(path.join(f.parentPath, f.name));
}
/**
 * Diske işleme hatası, yazılanların yerine ulaşmadığını mı gösteriyor (disk çekilmiş, ağ sürücüsü kopmuş)? Öyleyse son yazılanlara güvenilmez.
 * Bu emri hiç tanımayan sürücüler, silinmiş ya da başka programda açık dosya bundan sayılmaz.
 */
const UNSUPPORTED = ['EISDIR', 'EINVAL', 'ENOSYS', 'ENOTSUP', 'EPERM', 'EACCES'];
const lost = async (e, file) => (e.syscall === 'fdatasync' && !UNSUPPORTED.includes(e.code)) || unplugged(file);
/** Dosyanın diski yerinde yok mu? Yalnızca klasörü silinmişse disk yerindedir. Kopuk ağ sürücüsünün geç gelen yanıtı beklenmez. */
async function unplugged(file) {
  if (typeof file !== 'string') return false;
  const look = async () => { for (let d = path.dirname(file), up; ; d = up) { const st = await fs.promises.stat(d).catch(() => null); if (st) return !st.isDirectory(); if ((up = path.dirname(d)) === d) return true; } };
  let late; try { return await Promise.race([look(), new Promise((ok) => { late = setTimeout(ok, 3000, true); })]); } finally { clearTimeout(late); }
}
/** Diskteki boş yer; öğrenilemiyorsa null. */
const space = async (dir) => { const st = await fs.promises.statfs(dir).catch(() => null); return st && st.bavail * st.bsize; };
/**
 * Disk 4 GB'lık dosya tutabiliyor mu? FAT32 tutamaz, Windows bunu "yer yok" diye bildirir. Boş bir dosya büyütülerek bakılır, içine bir şey yazılmaz.
 * Diskte 4 GB boş yer yoksa neden anlaşılamaz, tutuyor sayılır.
 */
const BIG = 2 ** 32;
async function holdsBig(dir) {
  const free = await space(dir), { O_RDWR, O_CREAT, O_EXCL } = fs.constants, f = path.join(dir, `.lu-${crypto.randomUUID()}`); let h; if (free === null || free < BIG) return true;
  try { h = await fs.promises.open(f, O_RDWR | O_CREAT | O_EXCL | (process.platform === 'win32' ? 0x40 : 0)); await h.truncate(BIG); return true; } // 0x40 (O_TEMPORARY): program o an ölse de Windows siler
  catch (e) { return !['ENOSPC', 'EFBIG', 'EINVAL'].includes(e.code); }
  finally { if (h) await h.close().catch(() => {}); await fs.promises.rm(f, { force: true }).catch(() => {}); }
}
/** Başka diske taşır: önce hedefin yanına kopyalanır, tamamı diske yazılınca adını alır, sonra eskisi silinir. */
async function carry(from, to, onCopy) {
  const tmp = to + '.lupart', st = await fs.promises.stat(from), dir = path.dirname(to), free = await space(dir), no = (code) => { throw new LuError(code, null, { fatal: true }); };
  if (st.isFile()) { if (free !== null && free < st.size) no('space'); if (st.size >= BIG && !(await holdsBig(dir))) no('fat'); }
  if (onCopy) onCopy(tmp);
  try {
    await fs.promises.cp(from, tmp, { recursive: true, preserveTimestamps: true });
    await flush(tmp); await fs.promises.rename(tmp, to);
  } catch (e) { await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {}); throw e; }
  await fs.promises.rm(from, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
/** Windows'ta virüs tarayıcı ya da dizin oluşturucu dosyayı kısa süre kilitleyebilir; vazgeçmeden önce bekleyip dene. */
async function moveFile(from, to, onCopy) {
  for (let i = 0; ; i++) {
    try { return await fs.promises.rename(from, to); }
    catch (e) {
      if (e.code === 'EXDEV') return carry(from, to, onCopy);
      if (process.platform !== 'win32' || i > 11 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await sleep(Math.min(1000, 50 * 2 ** i));
    }
  }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flush: true });
  fs.renameSync(tmp, file);
}
/** Arayüzü bekletmeden yazar. Diske inmeden eskisinin yerine geçmez; keep() hayır derse yazılan atılır. */
async function writeJsonSafe(file, data, keep = () => true) {
  const tmp = file + '.yeni';
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(tmp, JSON.stringify(data), { mode: 0o600, flush: true });
  if (keep()) fs.renameSync(tmp, file); else await fs.promises.rm(tmp, { force: true });
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    // Bozuk dosyanın üzerine yazma: kenara al, kullanıcı kurtarabilsin.
    if (e.code !== 'ENOENT') { try { fs.renameSync(file, `${file}.bozuk-${Date.now()}`); } catch {} }
    return fallback;
  }
}

/** Aynı ada düşenleri ayırır: a.txt, a (2).txt, … Binlerce aynı ad gelse de her seferinde baştan aranmaz. */
class Unique {
  constructor() { this.used = new Set(); this.last = new Map(); }
  /** Klasörleri dosyalardan önce ayır: Windows'ta README dosyası ile readme klasörü aynı ada düşer. */
  keep(dir) { for (let d = dir, k; d !== '.' && !this.used.has((k = d.toUpperCase())); d = path.dirname(d)) this.used.add(k); }
  take(dir, name) {
    const [stem, ext] = splitExt(name), first = path.join(dir, name), k = first.toUpperCase();
    let out = first;
    for (let i = this.last.get(k) || 1; this.used.has(out.toUpperCase()); ) { out = path.join(dir, `${stem} (${++i})${ext}`); this.last.set(k, i); }
    this.used.add(out.toUpperCase());
    return out;
  }
}

/** Dosyanın internetten geldiğini Windows'a bildirir; çalıştırılınca SmartScreen uyarısı çıkar. */
const markWeb = (file) => (process.platform === 'win32' ? fs.promises.writeFile(file + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {}) : null);

/**
 * Windows, dosyanın uzak bir yerine ilk yazmada aradaki boşluğu sıfırla doldurur; 8 GB'ta bir dakika sürer ve o sırada bütün bağlantılar bekler.
 * NTFS'te "seyrek" işareti bunu önler. exFAT ve ağ sürücüsü gibi işareti tanımayan diskler hatırlanır.
 */
const sparse = {
  on: process.platform === 'win32', min: 16 * 2 ** 20, disks: new Map(),
  block: 8 * 2 ** 20, // işareti tanımayan diskte bir bağlantının tek seferde aldığı bölüm
  disk: (file) => path.parse(path.resolve(file)).root.toUpperCase(),
  /** Bu diskte işaretleme çalışıyor mu? Henüz denenmediyse undefined. */
  known(file) { return this.disks.get(this.disk(file)); },
  run: (file, on) => new Promise((ok) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'fsutil.exe'), ['sparse', 'setflag', file, on ? '1' : '0'], { windowsHide: true, timeout: 5000 }, (e) => ok(!e))),
  async mark(file) { const ok = await this.run(file, true), d = this.disk(file); if (ok || !this.disks.has(d)) this.disks.set(d, ok); return ok; },
  clear(file) { return this.run(file, false); },
};

module.exports = { sparse, LuError, sleep, Limiter, steady, trimEnd, sanitizeName, fitName, splitExt, Names, Unique, markWeb, flush, lost, unplugged, space, BIG, holdsBig, moveFile, exists, partSize, writeJsonAtomic, writeJsonSafe, readJson };
