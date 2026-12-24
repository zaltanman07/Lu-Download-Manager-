'use strict';
const fs = require('fs');
const path = require('path');
const { crc32 } = require('zlib');
const yauzl = require('yauzl');
const { pipeline } = require('stream/promises');
const { LuError, sanitizeName, Unique, markWeb } = require('./util');
const { zipName } = require('./zipview');

const openZip = (file) => new Promise((ok, no) => yauzl.open(file, { lazyEntries: true, decodeStrings: false, autoClose: false }, (e, z) => (e ? no(e) : ok(z))));
/** Girişin adı: UTF-8 işareti, Unicode ad alanı (0x7075) ya da eski kod sayfası. Kütüphane adı kendisi çözerse tek kötü ad bütün arşivi reddettirir. */
function entryName(e) {
  const raw = e.fileNameRaw, x = e.extraFields.find((f) => f.id === 0x7075 && f.data.length > 5 && f.data.readUInt32LE(1) === crc32(raw));
  return e.generalPurposeBitFlag & 0x800 ? raw.toString('utf8') : x ? x.data.toString('utf8', 5) : zipName(raw);
}
/** Bütün girişleri sırayla gezer. */
function walk(zip, visit) {
  return new Promise((resolve, reject) => {
    zip.on('error', reject); zip.on('end', resolve);
    zip.on('entry', (e) => { Promise.resolve(visit(e)).then(() => zip.readEntry(), reject); });
    zip.readEntry();
  });
}

const TOGETHER = 8; // bir arada yazılan dosya sayısı
/**
 * ZIP açar; dest'i kendisi oluşturur. Klasör dışına yazan yollar ve sembolik bağlar atlanır.
 * Diske sığmayacak ya da parolalı arşiv baştan reddedilir; yarıda kalırsa geriye çöp bırakmaz.
 * dest zaten varsa (yarım kalmış bir açma) içindekilerin üzerine yazar ve klasörü hiç silmez.
 */
async function unzip(file, dest, cancelled = () => false) {
  const root = path.resolve(dest), list = [], names = new Unique();
  const zip = await openZip(file); let made;
  try {
    let total = 0;
    await walk(zip, (e) => {
      const mode = (e.externalFileAttributes >>> 16) & 0o170000, name = entryName(e), isDir = /[\\/]$/.test(name), parts = name.split(/[\\/]+/).filter((p) => p && p !== '.');
      if (mode === 0o120000 || !parts.length || parts.length > 100 || parts.includes('..')) return;
      if (e.generalPurposeBitFlag & 1) throw new Error('şifreli');
      const out = path.join(root, ...parts.map(sanitizeName));
      names.keep(isDir ? out : path.dirname(out));
      total += e.uncompressedSize; list.push([e, out, isDir]);
    });
    if (!list.length && zip.entryCount) throw new Error('açılabilecek dosya yok');
    const st = await fs.promises.statfs(path.dirname(root)).catch(() => null);
    if (st && st.bavail * st.bsize < total + 5e7) throw new LuError('space');
    made = await fs.promises.mkdir(root, { recursive: true });
    let count = 0, failed = null; const left = list.values(), dirs = new Map(), stop = new AbortController();
    const folder = (d) => { if (!dirs.has(d)) dirs.set(d, fs.promises.mkdir(d, { recursive: true })); return dirs.get(d); };
    const one = async (e, at, isDir) => {
      if (isDir) return folder(at);
      const out = names.take(path.dirname(at), path.basename(at)); // Windows'ta aynı ada düşen iki dosya (Oku.txt ve OKU.txt) birbirini ezmesin
      await folder(path.dirname(out));
      const rs = await new Promise((ok, no) => zip.openReadStream(e, (x, s) => (x ? no(x) : ok(s))));
      await pipeline(rs, fs.createWriteStream(out, { flags: made ? 'wx' : 'w' }), { signal: stop.signal });
      await markWeb(out); // işaret arşivden çıkan programa da geçsin (Windows Gezgini gibi)
      const day = e.lastModFileDate ? e.getLastModDate() : 0; if (day > 0) await fs.promises.utimes(out, day, day).catch(() => {}); // fotoğraf ve belgeler bugünün tarihini almasın
      count++;
    };
    // Binlerce küçük dosyada asıl süre dosya açıp kapamaya gider: birkaçı bir arada yazılır. Biri hata verirse ötekiler de durur, ancak ondan sonra silinir.
    await Promise.all(Array.from({ length: TOGETHER }, async () => { for (const x of left) { if (failed) return; try { if (cancelled()) throw new LuError('aborted'); await one(...x); } catch (e) { failed ||= e; stop.abort(); } } }));
    if (failed) throw failed; return count;
  } catch (e) { if (made) await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {}); throw e; }
  finally { zip.close(); }
}
module.exports = { unzip };
