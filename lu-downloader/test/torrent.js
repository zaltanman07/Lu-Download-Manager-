'use strict';
// Torrent gerçek ağda, elle koşulur: node test/torrent.js [saniye]   Debian'ın kurulum görüntüsü üç yoldan başlatılır; künye ne zaman geliyor, veri kaç hızla akıyor, uygulama en çok ne kadar donuyor.
// ARAMA=48 gibi verilirse DHT'ye aynı anda o kadar soru gider (kütüphaneninki 16); SIFRE=1 ise eşlere önce şifreli bağlanılır.
const assert = require('assert'), { manager } = require('./helpers'), { shutdownTorrents, readTorrent } = require('../src/core/torrent');
const sure = (Number(process.argv[2]) || 20) * 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), at = 'https://cdimage.debian.org/debian-cd/current/amd64/bt-cd/';
async function dene(ad, url) {
  const t0 = performance.now(), sn = () => (performance.now() - t0) / 1000, m = manager(), o = { ad }; let T;
  const it = m.items.get(m.add({ url })); const bekle = async (ne, ms) => { const son = sn() + ms / 1000; while (!ne() && sn() < son && it.status !== 'error') await sleep(20); return ne() ? sn() : NaN; };
  try {
    await bekle(() => (T = m.torrentClient && m.torrentClient.torrents[0]), 20000); const d = m.torrentClient.dht; if (process.env.ARAMA) d._rpc.concurrency = Number(process.env.ARAMA);
    const kaynak = { dht: 0, tracker: 0, lsd: 0 }; let ilk = {}; if (T.discovery) dinle(); else T.once('infoHash', () => setImmediate(dinle));
    function dinle() { T.discovery.on('peer', (p, s) => { kaynak[s]++; ilk[s] ??= sn(); }); T.discovery.once('dhtAnnounce', () => { o.arama = sn(); }); }
    o.künye = await bekle(() => T.metadata, 90000); o.veri = await bekle(() => it.downloaded > 0, 60000); const n = it.downloaded, t1 = sn(); let en = 0, vuru = performance.now(); o.donma = 0; const olc = setInterval(() => { const x = performance.now(); o.donma = Math.max(o.donma, (x - vuru) / 1000 - 0.02); vuru = x; }, 20), son = performance.now() + sure; while (performance.now() < son && it.status === 'downloading') { await sleep(200); en = Math.max(en, it.peers || 0); } clearInterval(olc);
    Object.assign(o, { MB: (it.downloaded - n) / 1e6, hız: (it.downloaded - n) / 1e6 / (sn() - t1), eş: en, ilkEş: Math.min(...Object.values(ilk)), kaynak, düğüm: d._rpc.nodes.count(), durum: it.status, hata: it.error && it.error.code });
  } finally { await m.remove([it.id], true); await m.close(); await shutdownTorrents(); }
  const f = (x) => (typeof x === 'number' ? (Number.isFinite(x) ? x.toFixed(1) : '-') : x);
  console.log(`${ad.padEnd(24)} ilk eş ${f(o.ilkEş)} sn, künye ${f(o.künye)} sn, ilk veri ${f(o.veri)} sn, arama bitti ${f(o.arama)} sn, ${f(o.MB)} MB (${f(o.hız)} MB/sn), en uzun donma ${o.donma.toFixed(2)} sn, en çok ${o.eş} eş; bulunan: DHT ${o.kaynak.dht}, izleyici ${o.kaynak.tracker}, yerel ağ ${o.kaynak.lsd}; ${o.düğüm} düğüm, ${o.durum} ${o.hata || ''}`); return o;
}
/** DHT'nin herkesçe bilinen ilk düğümleri; ilk üçüne kütüphane sorar. */
async function yokla() {
  const s = require('k-rpc-socket')({ timeout: 3000 }), id = require('crypto').randomBytes(20);
  for (const [host, port] of [['router.bittorrent.com', 6881], ['router.utorrent.com', 6881], ['dht.transmissionbt.com', 6881], ['dht.libtorrent.org', 25401], ['dht.aelitis.com', 6881]]) {
    const t0 = performance.now(), y = await new Promise((r) => s.query({ host, port }, { q: 'find_node', a: { id, target: id } }, (e, x) => r(e ? e.code || e.message : `yanıt verdi, ${(((x.r || {}).nodes || []).length / 26) | 0} düğüm`))); console.log(`${host}:${port} ${y} (${Math.round(performance.now() - t0)} ms)`);
  }
  s.destroy();
}
(async () => {
  if (process.env.SIFRE) require('webtorrent/lib/peer').enableSecure(); await yokla(); const al = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r; };
  const ad = /href="(debian-[\d.]+-amd64-netinst\.iso\.torrent)"/.exec(await (await al(at)).text())[1], t = readTorrent(Buffer.from(await (await al(at + ad)).arrayBuffer())); console.log(t.name, t.infoHash);
  const yalin = `magnet:?xt=urn:btih:${t.infoHash}`, l = [];
  for (const [n, u] of [['yalnızca DHT', yalin], ['izleyicili bağlantı', yalin + t.announce.map((a) => '&tr=' + encodeURIComponent(a)).join('')], ['.torrent dosyası', at + ad], ['yalnızca DHT, yeniden', yalin]]) l.push(await dene(n, u));
  for (const o of l) assert.ok(o.künye < 90 && o.MB > 1, `${o.ad}: ${JSON.stringify(o)}`); console.log('gerçek torrent: hepsi indi'); process.exit(0);
})().catch((e) => { console.log('✗', e); process.exit(1); });
