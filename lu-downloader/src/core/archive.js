'use strict';
const fs = require('fs');
const path = require('path');
const yauzl = require('yauzl');
const { pipeline } = require('stream/promises');
const { sanitizeName } = require('./util');

/** ZIP açar. Klasör dışına yazan yollar ve sembolik bağlar atlanır. */
function unzip(file, dest) {
  const root = path.resolve(dest);
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, strictFileNames: false }, (err, zip) => {
      if (err) return reject(err);
      let count = 0;
      zip.on('error', reject).on('end', () => resolve(count));
      zip.on('entry', (e) => {
        (async () => {
          const mode = (e.externalFileAttributes >>> 16) & 0o170000;
          const parts = e.fileName.split(/[\\/]+/).filter((p) => p && p !== '.');
          if (mode === 0o120000 || !parts.length || parts.includes('..')) return;
          if (e.generalPurposeBitFlag & 1) throw new Error('şifreli');
          const out = path.join(root, ...parts.map(sanitizeName));
          if (/[\\/]$/.test(e.fileName)) { await fs.promises.mkdir(out, { recursive: true }); return; }
          await fs.promises.mkdir(path.dirname(out), { recursive: true });
          const rs = await new Promise((ok, no) => zip.openReadStream(e, (x, s) => (x ? no(x) : ok(s))));
          await pipeline(rs, fs.createWriteStream(out, { flags: 'wx' }));
          count++;
        })().then(() => zip.readEntry(), (x) => { zip.close(); reject(x); });
      });
      zip.readEntry();
    });
  });
}
module.exports = { unzip };
