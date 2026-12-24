'use strict';
const http = require('http');
const crypto = require('crypto');
const { steady } = require('./util');

/**
 * Tarayıcı eklentisinin konuştuğu yerel sunucu. Yalnızca 127.0.0.1'i dinler,
 * her istek kuruluma özel anahtar ister; web sayfaları (Origin/Host denetimi) erişemez.
 */
class Bridge {
  constructor({ token, handler }) { this.token = token; this.handler = handler; this.server = null; this.error = null; this.lastSeen = 0; }

  listen(port) {
    return new Promise((resolve) => {
      this.port = port;
      const s = (this.server = http.createServer((q, r) => this.handle(q, r)));
      s.on('error', (e) => { this.error = e.code; resolve(false); });
      s.listen(port, '127.0.0.1', () => { this.error = null; this.port = s.address().port; resolve(true); });
    });
  }
  close() { if (this.server) { this.server.close(); this.server.closeAllConnections(); this.server = null; } }

  ok(given) {
    const a = crypto.createHash('sha256').update(String(given || '')).digest();
    const b = crypto.createHash('sha256').update(this.token).digest();
    return crypto.timingSafeEqual(a, b);
  }

  handle(req, res) { return this.answer(req, res).catch(() => res.destroy()); } // istek yarıda kesildi
  async answer(req, res) {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' }); res.end(JSON.stringify(body)); };
    const origin = req.headers.origin;
    if (![`127.0.0.1:${this.port}`, `localhost:${this.port}`].includes(req.headers.host)) return send(403, { error: 'host' });
    if (origin && !/^(chrome|moz)-extension:\/\//.test(origin)) return send(403, { error: 'origin' });
    if (req.method !== 'POST') return send(405, { error: 'method' });
    if (!this.ok(req.headers['x-lu-token'])) return send(401, { error: 'token' });
    let body = '';
    req.setEncoding('utf8');
    for await (const c of req) { body += c; if (body.length > 4e6) return send(413, { error: 'size' }); }
    this.lastSeen = steady();
    let code = 200, out;
    try { const b = body ? JSON.parse(body) : {}; if (!b || typeof b !== 'object') throw new Error(); out = (await this.handler(req.url, b)) || { ok: true }; }
    catch (e) { code = 400; out = { error: e.code || 'bad' }; }
    send(code, out);
  }
}
module.exports = { Bridge };
