'use strict';
// Aynı anda yapılan işler: yavaş diskte silme, taşıma ya da ad değiştirme sürerken gelen ikinci istek.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const { DATA, sha, server, manager, until, settle } = require('./helpers');
const oku = (f) => sha(fs.readFileSync(f)), bekle = (ms) => new Promise((r) => setTimeout(r, ms));
async function ile(cfg, ayar, run) { const s = await server(cfg), m = manager(ayar); try { await run(s, m); } finally { await m.close(); s.close(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); } }
/** Bir dosya işlemini geciktirir. */
function yavas(ad, uyar, ms) { const eski = fs.promises[ad]; let n = 0; fs.promises[ad] = async (...a) => { if (uyar(...a)) { n++; await bekle(ms); } return eski(...a); }; return { get sayi() { return n; }, geri: () => { fs.promises[ad] = eski; } }; }

test('yeniden indir: yarım dosya silinirken sürdürülürse dosya kısa kalmıyor', () => ile({ delay: 6 }, { connections: 4 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 2e6); m.pause(id); await until(() => !m.tasks.size);
  const rm = yavas('rm', (f) => /lupart$/.test(f), 300);
  try { const p = m.redownload(id); await until(() => rm.sayi); m.resume(id); await bekle(100); await p; } finally { rm.geri(); }
  await settle(m, id); assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.equal(it.size, DATA.length); assert.equal(oku(it.path), sha(DATA)); assert.deepEqual(fs.readdirSync(it.dir), ['a.zip']);
}));

/** Biten dosya başka diske kopyalanırken işi yapar. Klasörler arası taşımaya "başka disk" yanıtı verilir. */
const tasinirken = (is) => ile({ delay: 4 }, { connections: 4 }, async (s, m) => {
  const cp = yavas('cp', () => true, 400), { rename } = fs.promises; fs.promises.rename = (a, b) => (/lupart$/.test(a) && path.dirname(a) !== path.dirname(b) ? Promise.reject(Object.assign(new Error('EXDEV'), { code: 'EXDEV' })) : rename(a, b));
  try { const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 1e6); m.update(id, { category: 'programs' }); s.delay = 0; await until(() => it.phase === 'moving' && cp.sayi); await is(m, it, s); } finally { cp.geri(); fs.promises.rename = rename; }
});
