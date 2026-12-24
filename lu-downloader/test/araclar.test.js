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
test('yt-dlp: bu bilgisayarda çalışmayan yeni sürüm kullanılmıyor, eskisiyle sürülüyor; bozulan dosya yenileniyor', async () => {
  const prog = process.platform === 'win32' ? fs.readFileSync(process.execPath) : Buffer.from('#!/bin/sh\necho 1\n'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-araç ğ-')); let veri = prog;
  const s = await server({ route: (q, r) => { r.end(q.url === '/SHA2-256SUMS' ? ADLAR.map((n) => `${sha(veri)}  ${n}\n`).join('') : veri); return true; } });
  try {
    const t = new Tools({ dir }); t.base = s.url + '/'; assert.equal(await t.updateYtdlp(), true); const ilk = t.ytdlp;
    veri = Buffer.from('antivirüsün bozduğu program'); eskit(t, 5); await assert.rejects(t.freshen(6), { code: 'toolrun' }); assert.equal(t.ytdlp, ilk); assert.deepEqual(fs.readdirSync(dir), [path.basename(ilk)]);
    veri = Buffer.concat([prog, Buffer.from('\n#2\n')]); eskit(t, 5); assert.equal(await t.freshen(6), true); assert.notEqual(t.ytdlp, ilk); assert.equal(await t.works(t.ytdlp), true);
    // Dosya bozulmuşsa aynı sürüm yeniden iner. O da çalışmıyorsa engelleniyordur: silinmez, her denemede baştan inmez.
    const boz = (f) => { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10 }); fs.writeFileSync(f, ''); }; boz(t.ytdlp); assert.equal(await t.heal(), true); assert.equal(await t.works(t.ytdlp), true);
    veri = Buffer.from('engellenen program'); boz(t.ytdlp = path.join(dir, `yt-dlp-${sha(veri).slice(0, 8)}${t.exe}`)); t.healed = -Infinity; assert.equal(await t.heal(), false); assert.deepEqual(fs.readFileSync(t.ytdlp), veri);
  } finally { s.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
test('bozulan araç bir kez yeniden iniyor; sağlamken, sistemin FFmpeg’i kullanılırken ya da bir saat dolmadan inmiyor', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-araç ğ-')), t = new Tools({ dir }), al = [], yaz = (...l) => l.forEach((f) => fs.writeFileSync(f, 'sağlam')); Object.assign(t, { ffdir: dir, ffmpeg: path.join(dir, 'ffmpeg' + t.exe), ffprobe: path.join(dir, 'ffprobe' + t.exe) });
  t.fetch = async (_u, f) => { al.push(path.basename(f, t.exe)); yaz(f); }; t.latest = async () => { al.push('yt-dlp'); yaz(t.ytdlp); return true; }; t.works = async (f) => fs.existsSync(f) && fs.readFileSync(f, 'utf8') === 'sağlam';
  try {
    yaz(t.ytdlp, t.ffmpeg, t.ffprobe); assert.equal(await t.heal(), false); t.healed = -Infinity; fs.writeFileSync(t.ffprobe, Buffer.alloc(5000)); assert.equal(await t.heal(), true); assert.deepEqual(al.splice(0), ['ffmpeg', 'ffprobe']);
    fs.writeFileSync(t.ffmpeg, Buffer.alloc(5000)); assert.equal(await t.heal(), false); t.healed = -Infinity; t.ffdir = path.join(dir, 'sistem'); assert.equal(await t.heal(), false); assert.deepEqual(al, []); assert.ok(fs.existsSync(t.ffmpeg));
    t.healed = -Infinity; fs.writeFileSync(t.ytdlp, Buffer.alloc(5000)); assert.equal(await t.heal(), true); assert.deepEqual(al, ['yt-dlp']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
