'use strict';
// FTP: sürdürme, kesilme, huysuz sunucular. Sunucu küçük ve ayarlanabilir; gerçek sunucuyla deneme test/motor/torrent.js'te.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), net = require('net'), crypto = require('crypto');
const { manager, until, settle, cekilirDisk } = require('./helpers');
const D = crypto.randomBytes(6e6), S = D.length;

/** cfg: dosyalar { yol: Buffer }, hiz (bayt/sn), sus ("bitti" yanıtı gelmiyor), ev (girince açılan klasör), once(komut, değer, yanıtla, soket): doğruysa komutu o yanıtlamıştır */
async function ftpd(cfg) {
  const st = { ev: '/', giden: 0, soketler: new Set(), komutlar: [], ...cfg }, tut = (k) => { st.soketler.add(k); k.on('close', () => st.soketler.delete(k)); k.on('error', () => {}); };
  const srv = net.createServer((k) => {
    tut(k); let bas = 0, veri = null, bekleyen = null, kalan = ''; const de = (x) => k.destroyed || k.write(x + '\r\n'); de('220 merhaba');
    const komut = (satir) => {
      const [, c, d = ''] = /^(\S+)\s?(.*)$/.exec(satir) || ['', '', '']; st.komutlar.push(satir); if (st.once && st.once(c, d, de, k)) return;
      const dosya = st.dosyalar[d.startsWith('/') ? d : st.ev + '/' + d];
      if (c === 'USER') return de('230 girildi'); if (['TYPE', 'STRU', 'OPTS'].includes(c)) return de('200 oldu'); if (c === 'PWD') return de(`257 "${st.ev}"`);
      if (c === 'SIZE') return de(dosya ? '213 ' + dosya.length : '550 yok'); if (c === 'REST') { bas = Number(d); return de('350 devam'); } if (c === 'QUIT') { de('221 güle güle'); return k.end(); }
      if (c === 'EPSV') { const v = net.createServer((x) => { tut(x); veri = x; v.close(); if (bekleyen) bekleyen(); }); return v.listen(0, '127.0.0.1', () => de(`229 (|||${v.address().port}|)`)); }
      if (c !== 'RETR') return de('502 bilinmiyor'); if (!dosya) return de('550 yok');
      de('150 geliyor'); const x0 = bas; bas = 0;
      const gonder = () => { const x = veri, t0 = Date.now(); veri = bekleyen = null; let p = x0; const it = () => { while (!x.destroyed) { if (p >= dosya.length) { x.end(); return st.sus || de('226 bitti'); } if (st.hiz && p - x0 > ((Date.now() - t0) / 1000) * st.hiz) return setTimeout(it, 10); const c = dosya.subarray(p, p + 32768); p += c.length; st.giden += c.length; if (!x.write(c)) return x.once('drain', it); } }; it(); };
      if (veri) gonder(); else bekleyen = gonder;
    };
    k.on('data', (b) => { kalan += b; for (let i; (i = kalan.indexOf('\r\n')) >= 0; ) { const s = kalan.slice(0, i); kalan = kalan.slice(i + 2); komut(s); } });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); st.url = `ftp://127.0.0.1:${srv.address().port}`; st.kapat = () => { for (const x of st.soketler) x.destroy(); srv.close(); }; return st;
}
async function ile(cfg, run) { const s = await ftpd({ dosyalar: { '/a.zip': D }, hiz: 6e6, ...cfg }), m = manager({ retries: 2 }); try { await run(s, m); } finally { await m.close(); s.kapat(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); } }
async function yarim(s, m) { const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id); await until(() => it.downloaded > 2e6); m.pause(id); await until(() => !m.tasks.size); s.giden = 0; return { id, it, vardi: it.downloaded }; }
const son = async (m, it, ms = 12000) => { await until(() => ['completed', 'error'].includes(it.status) && !it.phase, ms); return it; };
const dogru = (it, d) => { assert.equal(it.status, 'completed', JSON.stringify(it.error)); assert.ok(fs.readFileSync(it.path).equals(d), 'dosya bozuk'); };

test('SIZE yanıtsız kalınca (bağlantı koptu, sunucu meşgul) inen kısım atılmıyor', () => Promise.all([(d, k) => k.destroy(), (d) => d('450 meşgul'), (d) => d('550 şu an yok')].map((ne) => ile({}, async (s, m) => {
  const { id, it, vardi } = await yarim(s, m); let n = 0; s.once = (c, d, de, k) => c === 'SIZE' && !n++ && (ne(de, k), true);
  m.resume(id); dogru(await son(m, it), D); assert.ok(s.giden < S - vardi + 3e5, `inen ${vardi}, yeniden gönderilen ${s.giden}`);
}))));

test('ortadan başlatamayan sunucuda sürdürünce baştan iniyor', () => ile({}, async (s, m) => {
  const { id, it } = await yarim(s, m); s.once = (c, d, de) => c === 'REST' && (de('502 yok'), true); m.resume(id); dogru(await son(m, it), D);
}));

test('REST komutuna "olur" deyip yine baştan gönderen sunucuda dosya sınırsız büyümüyor', () => ile({}, async (s, m) => {
  const { id, it } = await yarim(s, m); s.once = (c, d, de) => c === 'REST' && (de('350 olur'), true); m.resume(id); dogru(await son(m, it), D);
}));

test('duraklatılınca aynı boyda başka içerikle değişen dosya eskisine karışmıyor', () => ile({}, async (s, m) => {
  const { id, it } = await yarim(s, m), yeni = (s.dosyalar['/a.zip'] = crypto.randomBytes(S)); m.resume(id); dogru(await son(m, it), yeni);
}));

test('sunucuda büyümeyi sürdüren dosya sonsuza dek yeniden indirilmiyor', () => ile({}, async (s, m) => {
  let n = 2e6; s.once = (c, d, de) => { if (c !== 'SIZE') return false; de('213 ' + n); s.dosyalar['/a.zip'] = D.subarray(0, (n += 40000)); return true; };
  const it = m.items.get(m.add({ url: s.url + '/a.zip' })); await son(m, it, 6000); dogru(it, D.subarray(0, it.size)); assert.ok(it.size >= 2e6);
}));

test('adres, girince açılan klasöre göre yazılmışsa dosya bulunuyor', () => ile({ ev: '/home/ali', dosyalar: { '/home/ali/a.zip': D } }, async (s, m) => dogru(await settle(m, m.add({ url: s.url + '/a.zip' })), D)));

test('sunucunun "bitti" yanıtı yolda kaybolunca inmiş dosya bekletilmiyor', () => ile({ hiz: 0, sus: true }, async (s, m) => {
  dogru(await son(m, m.items.get(m.add({ url: s.url + '/a.zip' })), 8000), D); assert.equal(s.komutlar.filter((k) => /^RETR/.test(k)).length, 1);
}));

test('disk yazmayı bölünce dosya bozulmuyor', () => ile({ hiz: 0 }, async (s, m) => {
  const { open } = fs.promises; let n = 0; fs.promises.open = async (...a) => { const f = await open(...a), { write } = f; if (/lupart$/.test(a[0])) f.write = (b, o, l, p) => write.call(f, b, o, ++n % 7 === 0 && l > 10 ? l >> 1 : l, p); return f; };
  try { dogru(await settle(m, m.add({ url: s.url + '/a.zip' })), D); assert.ok(n > 7); } finally { fs.promises.open = open; }
}));

test('listede adres değil dosya adı görünüyor (adreste parola olabilir), IPv6 adresine bağlanılıyor', async () => {
  const m = manager(), { Client } = require('basic-ftp'), { access } = Client.prototype; let sunucu; Client.prototype.access = async (o) => { sunucu = o.host; throw new Error('dur'); };
  try {
    const it = m.items.get(m.add({ url: 'ftp://ali:gizli@[::1]:2121/dizin/Y%C4%B1ll%C4%B1k%20Rapor.pdf' })); assert.deepEqual([it.name, it.category], ['Yıllık Rapor.pdf', 'documents']); await until(() => sunucu); assert.equal(sunucu, '::1');
  } finally { Client.prototype.access = access; await m.close(); fs.rmSync(m.root, { recursive: true, force: true }); }
});

test('program çöktükten sonra sunucuya ulaşılamazken elektrik giderse: ne ilerleme siliniyor ne de diske işlenmemiş bölüme güveniliyor', () => ile({ hiz: 3e6 }, async (s, m) => {
  const id = m.add({ url: s.url + '/a.zip' }), it = m.items.get(id), kayit = (y) => { y.save(); return JSON.parse(fs.readFileSync(y.file, 'utf8')).items[0]; };
  await until(() => it.downloaded > 1e6); await m.tasks.get(id).checkpoint(); const kesin = m.tasks.get(id).safe.downloaded; await until(() => it.downloaded > kesin + 5e5);
  const k = kayit(m), ham = fs.readFileSync(m.file), vardi = k.live.downloaded; assert.equal(k.downloaded, kesin); assert.ok(vardi > kesin); await m.close(); fs.writeFileSync(m.file, ham);
  s.once = (c, d, de, soket) => (soket.destroy(), true); const x = manager({ retries: 2 }, m.root); await until(() => x.tasks.size); await new Promise((r) => setTimeout(r, 300)); const l = kayit(x); assert.deepEqual([l.downloaded, l.live.downloaded], [kesin, vardi]); await x.close();
  const st = JSON.parse(ham); Object.assign(st, { boot: st.boot - 5000 }); st.items[0].downloaded = kesin; fs.writeFileSync(m.file, JSON.stringify(st)); const h = fs.openSync(k.partPath, 'r+'); fs.writeSync(h, Buffer.alloc(vardi - kesin), 0, vardi - kesin, kesin); fs.closeSync(h);
  s.once = null; s.giden = 0; const y = manager({ retries: 2 }, m.root); dogru(await son(y, y.items.get(id)), D); assert.ok(s.giden < S - kesin + 3e5, `kesin ${kesin}, gönderilen ${s.giden}`); await y.close();
}));
test('elektrik, biten dosya diske işlenmeden giderse kesin olan yerden sürüyor, baştan inmiyor', () => ile({}, async (s, m) => {
  const it = await settle(m, m.add({ url: s.url + '/a.zip' })); dogru(it, D); await until(() => !m.unsure.size); await m.close(); const st = JSON.parse(fs.readFileSync(m.file, 'utf8')), i = st.items[0], kesin = 4e6; st.boot -= 5000; i.unsure = { from: i.path + '.lupart', segments: [], downloaded: kesin, over: false }; fs.writeFileSync(m.file, JSON.stringify(st));
  const h = fs.openSync(i.path, 'r+'); fs.writeSync(h, Buffer.alloc(S - kesin), 0, S - kesin, kesin); fs.closeSync(h); s.giden = 0; const y = manager({ retries: 2 }, m.root), z = y.items.get(i.id); assert.notEqual(z.status, 'completed'); dogru(await son(y, z), D); assert.equal(z.path, i.path); assert.ok(s.giden < S - kesin + 3e5, String(s.giden)); await y.close();
}));

(process.platform === 'win32' ? test.skip : test)('disk çekilip takılınca diske indiği kesin olan yerden sürüyor, dosya sağlam', async () => { // Windows'ta: test/motor/disk.js
  const d = await cekilirDisk(), s = await ftpd({ dosyalar: { '/a.zip': D }, hiz: 4e6 }), m = manager({ retries: 1, baseDir: d.kok });
  try {
    const it = m.items.get(m.add({ url: s.url + '/a.zip' })); await until(() => it.downloaded > 1.5e6); await m.sync(Infinity); const kesin = it.downloaded; await until(() => it.downloaded > kesin + 1e6); d.cek(); await until(() => it.status === 'error' && !m.tasks.size);
    assert.equal(it.error.code, 'unplugged'); assert.ok(it.downloaded > 1.4e6 && it.downloaded <= kesin, `kesin ${kesin}, kayıtta ${it.downloaded}`); d.tak(); m.resume(it.id); dogru(await son(m, it), D);
  } finally { await m.close(); s.kapat(); d.birak(); fs.rmSync(m.root, { recursive: true, force: true, maxRetries: 5 }); }
});
