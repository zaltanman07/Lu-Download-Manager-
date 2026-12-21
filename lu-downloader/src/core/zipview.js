'use strict';
const { request } = require('./http');
const { LuError } = require('./util');

async function range(url, a, b, opts) {
  const { res } = await request(url, { ...opts, headers: { ...opts.headers, Range: `bytes=${a}-${b}` }, timeout: 15000 });
  if (res.statusCode !== 206) { res.destroy(); throw new LuError('ziplist'); }
  const out = []; let n = 0;
  for await (const c of res) { out.push(c); n += c.length; if (n > b - a + 1) { res.destroy(); throw new LuError('ziplist'); } }
  if (n !== b - a + 1) throw new LuError('incomplete');
  return Buffer.concat(out);
}

/** ZIP'i indirmeden içindekiler tablosunu okur (yalnızca dosyanın sonunu ister). */
async function listZip(url, size, opts) {
  if (!(size > 22)) throw new LuError('ziplist');
  const tail = await range(url, Math.max(0, size - 65557), size - 1, opts);
  const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (e < 0 || e + 22 > tail.length) throw new LuError('ziplist');
  const total = tail.readUInt16LE(e + 10), len = tail.readUInt32LE(e + 12), off = tail.readUInt32LE(e + 16);
  if (off === 0xffffffff || off + len > size || len > 32e6) throw new LuError('ziplist'); // ZIP64
  const at = size - tail.length, dir = off >= at ? tail.subarray(off - at, off - at + len) : len ? await range(url, off, off + len - 1, opts) : Buffer.alloc(0);
  const files = [];
  for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50 && files.length < 1000;) {
    const n = dir.readUInt16LE(p + 28), raw = dir.subarray(p + 46, p + 46 + n), utf = raw.toString('utf8'), name = utf.includes('\ufffd') ? raw.toString('latin1') : utf;
    if (!/[\\/]$/.test(name)) files.push({ name, size: dir.readUInt32LE(p + 24), locked: !!(dir.readUInt16LE(p + 8) & 1) });
    p += 46 + n + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
  }
  return { total, files };
}
module.exports = { listZip };
