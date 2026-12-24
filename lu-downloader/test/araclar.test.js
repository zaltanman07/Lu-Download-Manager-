'use strict';
// yt-dlp kendini güncel tutar: siteler değiştikçe eski sürüm videoları bulamaz olur.
const test = require('node:test'), assert = require('node:assert/strict'); const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { Tools } = require('../src/core/tools'); const { server } = require('./helpers');
const ADLAR = ['yt-dlp.exe', 'yt-dlp_arm64.exe', 'yt-dlp_linux', 'yt-dlp_linux_aarch64', 'yt-dlp_macos'], sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), eskit = (t, gun) => { const d = new Date(Date.now() - gun * 864e5); fs.utimesSync(t.ytdlp, d, d); t.tried = 0; };

test('yt-dlp: yeni sürüm yanına konuyor, aynıysa inmiyor, bozuk inen kullanılmıyor', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-araç ğ-')), hits = []; let veri = Buffer.from('sürüm 1'), ozet = null, kod = 200;
  const s = await server({ route: (q, r) => { hits.push(q.url); if (kod !== 200) { r.writeHead(kod); r.end(); return true; } r.end(q.url === '/SHA2-256SUMS' ? ADLAR.map((n) => `${ozet || sha(veri)}  ${n}\n`).join('') : veri); return true; } }), ara = () => hits.splice(0).map((u) => (u.includes('SHA') ? 'özet' : 'dosya'));
  try {
    let t = new Tools({ dir }); t.base = s.url + '/'; t.works = async () => true; const ilk = path.join(dir, `yt-dlp-${sha(veri).slice(0, 8)}${t.exe}`); assert.equal(await t.updateYtdlp(), true); assert.deepEqual([t.ytdlp, fs.readFileSync(ilk, 'utf8'), ara()], [ilk, 'sürüm 1', ['özet', 'dosya']]);
    assert.equal(await t.freshen(72), false); assert.deepEqual(ara(), [], 'yeni denetlenmişken sormamalı');
    eskit(t, 5); assert.equal(await t.freshen(72), false); assert.deepEqual(ara(), ['özet'], 'aynı sürüm yeniden inmemeli'); assert.ok(Date.now() - fs.statSync(ilk).mtimeMs < 5000, 'denetim tarihi yenilenmeli');
    veri = Buffer.from('sürüm 2'); eskit(t, 5); assert.deepEqual(await Promise.all([t.freshen(72), t.freshen(6), t.updateYtdlp()]), [true, true, true]); assert.deepEqual(ara(), ['özet', 'dosya'], 'aynı anda tek indirme'); const yeni = t.ytdlp; assert.notEqual(yeni, ilk); assert.ok(fs.existsSync(ilk), 'çalışıyor olabilecek sürüm silinmemeli');
    ozet = 'a'.repeat(64); eskit(t, 5); await assert.rejects(t.freshen(6), { code: 'checksum' }); ozet = 'bozuk'; eskit(t, 5); await assert.rejects(t.freshen(6), { code: 'tools' }); ozet = null; kod = 500; eskit(t, 5); await assert.rejects(t.freshen(6), { code: 'tools' }); ara();
    assert.equal(await t.freshen(6), false); assert.deepEqual(ara(), [], 'başarısız denetim bir saat yinelenmemeli'); assert.equal(t.ytdlp, yeni); assert.deepEqual(fs.readdirSync(dir).sort(), [ilk, yeni].map((f) => path.basename(f)).sort());
    // Uygulama yeniden açılınca en yenisi kullanılır; eskiler ve yarım inenler gider, başka dosyaya dokunulmaz.
    fs.utimesSync(yeni, new Date(), new Date()); for (const f of ['yt-dlp-12345678.exe.tmp', 'oturum-x.txt', 'yt-dlp-notlarim.txt']) fs.writeFileSync(path.join(dir, f), 'x'); t = new Tools({ dir }); assert.equal(t.ytdlp, yeni); assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(yeni), 'yt-dlp-notlarim.txt'].sort());
    // 1.2.0'dan kalan adsız sürüm tanınıyor
    fs.renameSync(yeni, path.join(dir, 'yt-dlp' + t.exe)); t = new Tools({ dir }); assert.equal(t.ytdlp, path.join(dir, 'yt-dlp' + t.exe)); assert.equal(new Tools({ dir: path.join(dir, 'yok') }).ready, false);
  } finally { s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
test('yt-dlp: bu bilgisayarda çalışmayan yeni sürüm kullanılmıyor, eskisiyle sürülüyor', async () => {
  const prog = process.platform === 'win32' ? fs.readFileSync(process.execPath) : Buffer.from('#!/bin/sh\necho 1\n'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-araç ğ-')); let veri = prog;
  const s = await server({ route: (q, r) => { r.end(q.url === '/SHA2-256SUMS' ? ADLAR.map((n) => `${sha(veri)}  ${n}\n`).join('') : veri); return true; } });
  try {
    const t = new Tools({ dir }); t.base = s.url + '/'; assert.equal(await t.updateYtdlp(), true); const ilk = t.ytdlp;
    veri = Buffer.from('antivirüsün bozduğu program'); eskit(t, 5); await assert.rejects(t.freshen(6), { code: 'toolrun' }); assert.equal(t.ytdlp, ilk); assert.deepEqual(fs.readdirSync(dir), [path.basename(ilk)]);
    veri = Buffer.concat([prog, Buffer.from('\n#2\n')]); eskit(t, 5); assert.equal(await t.freshen(6), true); assert.notEqual(t.ytdlp, ilk); assert.equal(await t.works(t.ytdlp), true);
  } finally { s.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
