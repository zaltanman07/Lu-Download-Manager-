'use strict';
const path = require('path');
const { LuError, sanitizeName } = require('./util');

let client = null;
function getClient() {
  if (!client || client.destroyed) {
    const WebTorrent = require('webtorrent');
    client = new WebTorrent({ maxConns: 80 });
    client.on('error', () => {}); // hata ilgili torrentte ele alınır
  }
  return client;
}

class TorrentTask {
  constructor(item, ctx) { this.item = item; this.ctx = ctx; this.stopped = false; }
  stop() { this.stopped = true; if (this.cancel) this.cancel(); }

  async run() {
    const it = this.item, ctx = this.ctx;
    const c = getClient();
    ctx.applyTorrentLimits(c);
    let source = it.url;
    if (/^https?:/i.test(source)) {
      const { request, httpError } = require('./http');
      const { res } = await request(source, ctx.httpOptions(it));
      if (res.statusCode >= 400) { res.destroy(); throw httpError(res); }
      const parts = []; let n = 0;
      for await (const b of res) { n += b.length; if (n > 20e6) { res.destroy(); throw new LuError('torrent', null, { fatal: true }); } parts.push(b); }
      source = Buffer.concat(parts);
    } else if (/^file:/i.test(source)) source = await require('fs').promises.readFile(require('url').fileURLToPath(source));
    if (this.stopped) throw new LuError('aborted');

    let t, timer;
    try {
      await new Promise((resolve, reject) => {
        this.cancel = () => reject(new LuError('aborted'));
        it.phase = 'metadata';
        t = c.add(source, { path: it.dir });
        t.on('error', (e) => reject(new LuError(/duplicate/i.test(e.message) ? 'duplicate' : 'torrent', e.message, { fatal: true })));
        c.once('error', (e) => reject(new LuError('torrent', e.message, { fatal: true })));
        t.on('ready', () => {
          it.phase = null;
          it.name = sanitizeName(t.name); it.size = t.length;
          it.files = t.files.slice(0, 500).map((f) => ({ name: f.path, size: f.length }));
          it.path = path.join(it.dir, t.files.length === 1 ? t.files[0].path : t.name);
          ctx.onBytes(it, 0);
        });
        t.on('download', (n) => { it.downloaded = Math.min(t.downloaded, t.length || Infinity); ctx.onBytes(it, n); });
        timer = setInterval(() => { it.peers = t.numPeers; it.uploaded = t.uploaded; }, 1000);
        t.on('done', resolve);
      });
      it.downloaded = it.size;
    } finally {
      clearInterval(timer); it.phase = null; it.peers = 0;
      // Bitince paylaşımı sürdürmez; dosyalar yerinde kalır.
      if (t && !t.destroyed) await new Promise((r) => t.destroy({ destroyStore: false }, r));
    }
  }
}

function shutdownTorrents() { return new Promise((r) => (client && !client.destroyed ? client.destroy(() => r()) : r())); }
module.exports = { TorrentTask, shutdownTorrents };
