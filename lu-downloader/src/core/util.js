'use strict';
const path = require('path');
const fs = require('fs');

class LuError extends Error {
  /** @param {string} code Arayüzde çevrilen hata kodu */
  constructor(code, message, opts = {}) {
    super(message || code);
    this.code = code;
    this.fatal = !!opts.fatal;
    this.status = opts.status;
    this.retryAfter = opts.retryAfter;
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

/** Hız sınırlayıcı. rate = bayt/sn, 0 = sınırsız. */
class Limiter {
  constructor(rate = 0) { this.rate = rate; this.next = 0; }
  setRate(rate) {
    this.rate = Math.max(0, Number(rate) || 0);
    this.next = 0;
  }
  async take(bytes, signal) {
    if (!this.rate) return;
    const now = Date.now();
    this.next = Math.max(this.next, now - 100) + (bytes / this.rate) * 1000;
    // Kısa dilimlerle bekle ki sınır kaldırıldığında indirme hemen hızlansın.
    const until = this.next;
    while (this.rate && this.next >= until) {
      const left = until - Date.now();
      if (left <= 4) return;
      await sleep(Math.min(left, 250), signal);
    }
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

function sanitizeName(name) {
  let n = String(name || '')
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (!n || /^\.+$/.test(n)) n = 'indirme';
  if (RESERVED.test(n)) n = '_' + n;
  // Dosya sistemleri 255 bayt ile sınırlı; ".lupart" ve " (n)" için pay bırak.
  if (Buffer.byteLength(n) > 220) {
    const ext = path.extname(n).slice(0, 20);
    let base = n.slice(0, n.length - path.extname(n).length);
    while (Buffer.byteLength(base + ext) > 220) base = base.slice(0, -1);
    n = base + ext;
  }
  return n;
}

function exists(p) {
  return fs.promises.access(p).then(() => true, () => false);
}

/** Klasörde boş bir ad bulur: dosya.zip, dosya (2).zip, ... */
async function uniquePath(dir, name, taken = () => false) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) {
    const p = path.join(dir, i === 1 ? name : `${base} (${i})${ext}`);
    if (!taken(p) && !(await exists(p))) return p;
  }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    // Bozuk dosyanın üzerine yazma: kenara al, kullanıcı kurtarabilsin.
    if (e.code !== 'ENOENT') { try { fs.renameSync(file, `${file}.bozuk-${Date.now()}`); } catch {} }
    return fallback;
  }
}

module.exports = { LuError, sleep, Limiter, sanitizeName, uniquePath, exists, writeJsonAtomic, readJson };
