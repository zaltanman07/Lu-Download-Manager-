'use strict';
const fs = require('fs');
const path = require('path');
const yauzl = require('yauzl');
const { pipeline } = require('stream/promises');
const { LuError, sanitizeName } = require('./util');

const openZip = (file) => new Promise((ok, no) => yauzl.open(file, { lazyEntries: true, strictFileNames: false, autoClose: false }, (e, z) => (e ? no(e) : ok(z))));
/** Bütün girişleri sırayla gezer. */
function walk(zip, visit) {
  return new Promise((resolve, reject) => {
    zip.on('error', reject); zip.on('end', resolve);
    zip.on('entry', (e) => { Promise.resolve(visit(e)).then(() => zip.readEntry(), reject); });
    zip.readEntry();
  });
}

/**
 * ZIP açar; dest'i kendisi oluşturur. Klasör dışına yazan yollar ve sembolik bağlar atlanır.
 * Diske sığmayacak ya da parolalı arşiv baştan reddedilir; yarıda kalırsa geriye çöp bırakmaz.
 */
async function unzip(file, dest, cancelled = () => false) {
  const root = path.resolve(dest), list = [];
  const zip = await openZip(file);
  try {
    let total = 0;
    await walk(zip, (e) => {
      const mode = (e.externalFileAttributes >>> 16) & 0o170000, parts = e.fileName.split(/[\\/]+/).filter((p) => p && p !== '.');
      if (mode === 0o120000 || !parts.length || parts.includes('..')) return;
      if (e.generalPurposeBitFlag & 1) throw new Error('şifreli');
      total += e.uncompressedSize; list.push([e, path.join(root, ...parts.map(sanitizeName)), /[\\/]$/.test(e.fileName)]);
    });
    const st = await fs.promises.statfs(path.dirname(root)).catch(() => null);
    if (st && st.bavail * st.bsize < total + 5e7) throw new LuError('space');
    await fs.promises.mkdir(root, { recursive: true });
    let count = 0;
    for (const [e, out, isDir] of list) {
      if (cancelled()) throw new LuError('aborted');
      if (isDir) { await fs.promises.mkdir(out, { recursive: true }); continue; }
      await fs.promises.mkdir(path.dirname(out), { recursive: true });
      const rs = await new Promise((ok, no) => zip.openReadStream(e, (x, s) => (x ? no(x) : ok(s))));
      await pipeline(rs, fs.createWriteStream(out, { flags: 'wx' }));
      count++;
    }
    return count;
  } catch (e) { await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {}); throw e; }
  finally { zip.close(); }
}
module.exports = { unzip };
