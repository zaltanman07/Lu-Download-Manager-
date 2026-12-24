'use strict';
// Altyazı: gerçek yt-dlp ve FFmpeg ile, videoyla birlikte kendiliğinden inmesi
const { t, go, until, fs } = require('./ortak'); const assert = require('assert'); const path = require('path'); const { execFileSync } = require('child_process');
const { hazirla, yayin, mgr, bitti, bak, dosya, ok, Y, araclar } = require('./yayin'); const { parse, decode } = require('../../src/core/subs');

const TR = 'WEBVTT\n\n00:00.000 --> 00:03.000\nMerhaba ğüş, nasılsın?\n\n00:04.000 --> 00:06.000\nBugün hava çok güzel\n', EN = 'WEBVTT\n\n00:00.000 --> 00:03.000\nHello, how are you?\n\n00:04.000 --> 00:06.000\nI think it is the best day and you know it\n';
const satir = (f) => parse(decode(fs.readFileSync(f))).map((c) => [c.from, c.to, c.text]), yan = (it, tail = '.srt') => it.path.replace(/\.\w+$/, tail), ad = (it) => 'Video/' + it.name;
const ver = (r, body, type = 'text/vtt') => { r.writeHead(200, { 'Content-Type': type }); r.end(body); return true; };
const ana = (subs) => '#EXTM3U\n' + subs.map(([lang, name, uri, more = '']) => `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="${name}"${lang ? `,LANGUAGE="${lang}"` : ''}${more},URI="${uri}"\n`).join('') + '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="ses",DEFAULT=YES,AUTOSELECT=YES,URI="ses.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=700000,RESOLUTION=640x360,CODECS="avc1.64001e,mp4a.40.2",AUDIO="a",SUBTITLES="s"\nv360.m3u8\n';
/** Yayın listesi ve altyazıları verilen sunucu: { 'tr.vtt': metin, 'x.vtt': (istek, yanıt) => … }. */
const sun = (c, list, files, o) => yayin(c, { ...o, route: (q, r) => { const u = q.url.split('?')[0].slice(1); if (u === 'yayin.m3u8') return ver(r, ana(list), 'application/vnd.apple.mpegurl'); if (!(u in files)) return false; if (typeof files[u] === 'function') return files[u](q, r) !== false; return ver(r, files[u], /m3u8$/.test(u) ? 'application/vnd.apple.mpegurl' : /html/.test(u) ? 'text/html' : 'text/vtt'); } });
const indir = (m, s, media = {}, more = {}) => bitti(m, m.add({ url: s.url + '/yayin.m3u8', media: { quality: 'best', ...media }, ...more }));
/** YouTube gibi hem elle hazırlanmış hem otomatik altyazısı olan site: sayfası JSON'dur, okuyucusu denemeye özel eklentidir. */
function site(m) {
  const d = path.join(m.tools.plugins(), 'deneme', 'yt_dlp_plugins', 'extractor'); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'deneme.py'), "from yt_dlp.extractor.common import InfoExtractor\nclass LuDenemeIE(InfoExtractor):\n    _VALID_URL = r'https?://127\\.0\\.0\\.1:\\d+/deneme/(?P<id>\\w+)'\n    def _get_subtitles(self, url):\n        return self._download_json(url + '/yok', 'x')\n    def _real_extract(self, url):\n        d = self._download_json(url, 'x')\n        return {'id': self._match_id(url), **d, **({'subtitles': self.extract_subtitles(url), 'automatic_captions': self.extract_automatic_captions(url)} if d.get('ayri') else {})}\n");
}
const sayfa = (s, subtitles, automatic_captions) => { const f = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [].concat(v).map((u) => ({ url: s.url + '/' + u, ext: u.split('.').pop(), name: k }))])); return JSON.stringify({ title: 'Deneme', formats: [{ url: s.url + '/film.mp4', ext: 'mp4', format_id: '1', height: 720 }], subtitles: f(subtitles), automatic_captions: f(automatic_captions) }); };

t('A1 yayının altyazısı kendiliğinden iner: iki dil, videonun yanında', async (c) => {
  const s = await sun(c, [['tr', 'Türkçe', 'tr.m3u8'], ['en', 'English', 'en.m3u8'], ['de', 'Deutsch', 'de.m3u8']], Object.fromEntries(['tr', 'en', 'de'].flatMap((l) => [[l + '.m3u8', `#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXTINF:12,\n${l}.vtt\n#EXT-X-ENDLIST\n`], [l + '.vtt', { tr: TR, en: EN, de: EN }[l]]]))), m = mgr(c), it = await indir(m, s); ok(it);
  assert.deepEqual(dosya(m).sort(), [ad(it).replace('.mp4', '.en.srt'), ad(it), ad(it).replace('.mp4', '.srt')].sort()); assert.deepEqual(satir(yan(it)), [[0, 3000, 'Merhaba ğüş, nasılsın?'], [4000, 6000, 'Bugün hava çok güzel']]); assert.equal(satir(yan(it, '.en.srt'))[0][2], 'Hello, how are you?');
  assert.deepEqual(it.subs, [{ lang: 'tr', auto: false }, { lang: 'en', auto: false }]); assert.ok(!s.hits.includes('/de.vtt'), 'istenmeyen dil indi'); assert.deepEqual([it.tracks, it.texts], [undefined, undefined]); assert.equal(bak(it.path).h, 360);
}, 60000);
t('A2 videonun içine koyma ve ikisi birden', async (c) => {
  const s = await sun(c, [['tur', 'Türkçe', 'tr.vtt'], ['eng', 'English', 'en.vtt']], { 'tr.vtt': TR, 'en.vtt': EN }), m = mgr(c, { subsMode: 'embed' }), it = await indir(m, s); ok(it); assert.deepEqual(dosya(m), [ad(it)]);
  const iz = (f) => JSON.parse(execFileSync(araclar().ffprobe, ['-v', 'error', '-select_streams', 's', '-show_entries', 'stream=codec_name:stream_tags=language,title,handler_name', '-of', 'json', f])).streams.map((x) => [x.codec_name, x.tags.language, x.tags.title || x.tags.handler_name]);
  assert.deepEqual(iz(it.path), [['mov_text', 'tur', 'Türkçe'], ['mov_text', 'eng', 'English']]); assert.deepEqual(bak(it.path).tur, ['video', 'audio', 'subtitle', 'subtitle']); assert.equal(it.size, fs.statSync(it.path).size);
  const cikti = execFileSync(araclar().ffmpeg, ['-v', 'error', '-i', it.path, '-map', '0:s:0', '-f', 'srt', '-'], { encoding: 'utf8' }); assert.deepEqual(parse(cikti).map((x) => [x.from, x.to, x.text]), [[0, 3000, 'Merhaba ğüş, nasılsın?'], [4000, 6000, 'Bugün hava çok güzel']]);
  m.setSettings({ subsMode: 'both', subLang2: '' }); const b = await indir(m, s, {}, { allowDuplicate: true }); ok(b); assert.equal(iz(b.path).length, 1); assert.ok(fs.existsSync(yan(b)));
}, 80000);
t('A3 bozuk, eksik, takılan altyazı videoyu düşürmüyor, bekletmiyor', async (c) => {
  for (const [neden, dosyalar] of Object.entries({
    '404': { 'tr.vtt': (q, r) => { r.writeHead(404); r.end(); } }, '500': { 'tr.vtt': (q, r) => { r.writeHead(500); r.end(); } }, 'giriş sayfası': { 'tr.vtt': (q, r) => { ver(r, '<html><body>Giriş yapın</body></html>', 'text/html'); } }, 'boş': { 'tr.vtt': (q, r) => { ver(r, ''); } },
    'resim zaman çizelgesi': { 'tr.vtt': 'WEBVTT\n\n00:00.000 --> 00:05.000\nkapak.jpg#xywh=0,0,160,90\n' }, 'yanıt vermiyor': { 'tr.vtt': () => {} }, 'yarıda kalıyor': { 'tr.vtt': (q, r) => { r.writeHead(200, { 'Content-Type': 'text/vtt', 'Content-Length': 5000 }); r.write(TR); } },
  })) {
    const s = await sun(c, [['tr', 'Türkçe', 'tr.vtt']], dosyalar), m = mgr(c), id = m.add({ url: s.url + '/yayin.m3u8', media: { quality: 'best' } }), it = m.items.get(id); let ilk = 0, son = 0;
    await until(() => { if (!ilk && it.downloaded > 0) ilk = Date.now(); if (!son && it.phase) son = Date.now(); return ['completed', 'error'].includes(it.status); }, 60000); ok(it); const bekledi = Date.now() - (son || Date.now());
    assert.deepEqual([neden, it.subs], [neden, [{ lang: 'tr', bad: true }]]); assert.deepEqual(dosya(m), [ad(it)]); assert.ok(bekledi < 12500, `${neden}: ${bekledi} ms`); console.log(`         ${neden}: video bitince ${bekledi} ms beklendi`);
  }
}, 150000);
t('A4 kesit indirilince altyazı da kesite göre kayıyor; duraklatıp sürdürünce ikinci kez kaymıyor', async (c) => {
  const s = await sun(c, [['tr', 'Türkçe', 'tr.vtt']], { 'tr.vtt': TR }), m = mgr(c), it = await indir(m, s, { from: '0:03.5', to: '7' }); ok(it); assert.deepEqual(satir(yan(it)), [[500, 2500, 'Bugün hava çok güzel']]);
  const i2 = m.items.get(m.add({ url: s.url + '/yayin.m3u8', media: { quality: 'best', from: '4', to: '8' } })); await until(() => i2.partPath && fs.existsSync(path.join(i2.partPath, 'ham-0-m-0')), 30000); m.pause(i2.id); await until(() => !m.tasks.size, 8000); m.resume(i2.id); await bitti(m, i2.id); ok(i2); assert.deepEqual(satir(yan(i2)), [[0, 2000, 'Bugün hava çok güzel']]);
}, 80000);
t('A5 otomatik altyazı: insan çevirisi yoksa iner, iyisi varken inmez', async (c) => {
  const f = { 'tr.vtt': TR, 'en.vtt': EN }, dene = async (sub, oto, ayar = {}, kir = {}) => { let sy; const s = await yayin(c, { route: (q, r) => { const u = q.url.slice(1); if (/^deneme/.test(u)) return ver(r, sy, 'application/json'); if (kir[u]) { r.writeHead(kir[u]); r.end(); return true; } return u.endsWith('.vtt') ? ver(r, /^tr/.test(u) ? TR : EN) : false; } }), m = mgr(c, ayar); site(m); sy = sayfa(s, sub, oto); const it = await bitti(m, m.add({ url: s.url + '/deneme/a', kind: 'media', media: {} })); ok(it); return [it.subs, s.hits.filter((x) => /vtt/.test(x)).sort()]; };
  assert.deepEqual(await dene({ en: 'en.vtt' }, { 'en-orig': 'en-orig.vtt', en: 'en-oto.vtt', tr: 'tr-oto.vtt', 'tr-en': 'tr-ceviri.vtt' }), [[{ lang: 'tr', auto: true }, { lang: 'en', auto: false }], ['/en.vtt', '/tr-ceviri.vtt']], 'insan yapımından çevrilen seçilmeli');
  assert.deepEqual(await dene({}, { 'en-orig': 'en-orig.vtt', en: 'en-oto.vtt', tr: 'tr-oto.vtt', de: 'de.vtt' }), [[{ lang: 'tr', auto: true }, { lang: 'en', auto: true }], ['/en-orig.vtt', '/tr-oto.vtt']]);
  assert.deepEqual(await dene({}, { 'tr-orig': 'tr-orig.vtt', tr: 'tr-oto.vtt', en: 'en-oto.vtt' }), [[{ lang: 'tr', auto: true }], ['/tr-orig.vtt']], 'Türkçe videoya makine çevirisi İngilizce gereksiz');
  assert.deepEqual(await dene({}, { tr: 'tr-oto.vtt' }, { subsAuto: false }), [[], []]); assert.deepEqual(await dene({ tr: 'tr.vtt' }, { 'tr-orig': 'tr-orig.vtt' }, { subs: false }), [undefined, []]);
  assert.deepEqual(await dene({ en: 'en.vtt' }, { tr: 'tr-oto.vtt' }, {}, { 'tr-oto.vtt': 429 }), [[{ lang: 'en', auto: false }, { lang: 'tr', bad: true }], ['/en.vtt', ...Array(4).fill('/tr-oto.vtt')].slice(0, 5)].map((x, i) => (i ? x.filter((y, n, a) => a.indexOf(y) === n) : x)));
}, 120000);
t('A6 tarayıcının sayfada gördüğü altyazılar', async (c) => {
  const parca = 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n\n00:00.000 --> 00:02.000\nYayının parçası, şimdi ğ\n', s = await sun(c, [], { 'kapak.vtt': 'WEBVTT\n\n00:00.000 --> 00:05.000\nk.jpg#xywh=0,0,160,90\n', 'parca.vtt': parca, 'film_tr.vtt': TR, 'film_en.srt': EN.replace('WEBVTT\n\n', '1\n') }), m = mgr(c);
  const tracks = [{ url: s.url + '/kapak.vtt', lang: '', name: '' }, { url: s.url + '/parca.vtt' }, { url: s.url + '/yok.vtt', name: 'Türkçe' }, { url: s.url + '/film_tr.vtt' }, { url: s.url + '/film_en.srt', name: 'English' }];
  const it = await indir(m, s, {}, { tracks }); ok(it); assert.deepEqual(it.subs, [{ lang: 'tr', auto: false }, { lang: 'en', auto: false }]); assert.equal(satir(yan(it))[0][2], 'Merhaba ğüş, nasılsın?'); assert.equal(satir(yan(it, '.en.srt')).length, 2);
  // Düz dosya: video kendi motorumuzla iner, altyazı yanına yazılır; ad değişince ve silinince birlikte gider.
  const id = m.add({ url: s.url + '/film.mp4', kind: 'http', name: 'Bölüm 1.mp4', keepName: true, tracks: [{ text: TR, name: 'Türkçe' }] }), d = await bitti(m, id); ok(d); assert.equal(d.kind, 'http'); await until(() => d.subs); assert.deepEqual([d.subs, path.basename(yan(d)), satir(yan(d)).length], [[{ lang: 'tr' }], 'Bölüm 1.srt', 2]);
  await m.rename(id, 'Yeni ad.mp4'); assert.ok(fs.existsSync(yan(d)) && path.basename(yan(d)) === 'Yeni ad.srt' && !fs.existsSync(path.join(path.dirname(d.path), 'Bölüm 1.srt'))); const cop = []; m.on('trash', (f) => cop.push(path.basename(f))); await m.remove([id], true); assert.deepEqual(cop, ['Yeni ad.mp4', 'Yeni ad.srt']);
}, 60000);
t('A7 yüzlerce parçalı yayın altyazısı eksiksiz ve sırasıyla birleşiyor', async (c) => {
  const n = 300, f = { 'tr.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-PLAYLIST-TYPE:VOD\n' + Array.from({ length: n }, (_, i) => `#EXTINF:4,\np${i}.vtt\n`).join('') + '#EXT-X-ENDLIST\n' }; const z = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.000`;
  for (let i = 0; i < n; i++) f[`p${i}.vtt`] = `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n\n${z(i * 4)} --> ${z(i * 4 + 3)}\nSatır ${i} ğş\n`;
  const s = await sun(c, [['tr', 'Türkçe', 'tr.m3u8']], f), m = mgr(c), it = await indir(m, s); ok(it); const x = satir(yan(it)); assert.equal(x.length, n); x.forEach((y, i) => assert.deepEqual(y, [i * 4000, i * 4000 + 3000, `Satır ${i} ğş`]));
}, 60000);
t('A8 dili yazmayan ya da yanlış yazan altyazı içeriğinden tanınıyor; eski Windows kodlaması, ASS ve TTML okunuyor', async (c) => {
  const cp = Buffer.from([...'1\r\n00:00:01,000 --> 00:00:02,000\r\nBug\xfcn \xe7ok g\xfczel, \xfea\xf0\xfdrd\xfdm, i\xfe yok\r\n'].map((x) => x.charCodeAt(0))), sf = (t) => `<html><head><title>Film</title></head><body><video src="/film.mp4">${t}</video></body></html>`, al = async (html, files, ayar) => { const s = await yayin(c, { route: (q, r) => (q.url === '/izle' ? ver(r, html, 'text/html') : q.url.slice(1) in files ? ver(r, files[q.url.slice(1)], 'text/plain') : false) }), m = mgr(c, ayar), it = await bitti(m, m.add({ url: s.url + '/izle', kind: 'media', media: {} })); ok(it); return [it.subs, fs.existsSync(yan(it)) ? satir(yan(it)).map((x) => x[2]) : null]; };
  assert.deepEqual(await al(sf('<track src="/a.srt" label="Altyazı">'), { 'a.srt': cp }), [[{ lang: 'tr', auto: false }], ['Bugün çok güzel, şağırdım, iş yok']]);
  assert.deepEqual(await al(sf('<track src="/a.vtt" srclang="en">'), { 'a.vtt': TR }), [[{ lang: 'tr', auto: false }], ['Merhaba ğüş, nasılsın?', 'Bugün hava çok güzel']]);
  assert.deepEqual(await al(sf('<track src="/a.vtt" srclang="de" label="Deutsch">'), { 'a.vtt': 'WEBVTT\n\n00:01.000 --> 00:02.000\nIch weiß es nicht\n' }), [[], null]);
  assert.deepEqual(await al(sf('<track src="/a.ass" srclang="tr">'), { 'a.ass': '[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,{\\an8}Üst, yazı\\Nalt\n' }), [[{ lang: 'tr', auto: false }], ['Üst, yazı\nalt']]);
  assert.deepEqual(await al(sf('<track src="/a.ttml" srclang="tr">'), { 'a.ttml': '<?xml version="1.0" encoding="utf-8"?><tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:00:01.000" end="00:00:02.000">Merhaba<br/>dünya ğş</p></div></body></tt>' }), [[{ lang: 'tr', auto: false }], ['Merhaba\ndünya ğş']]);
}, 90000);
t('A9 pencerede seçilen dil, "yok" ve yalnızca ses', async (c) => {
  const s = await sun(c, [['tr', 'Türkçe', 'tr.vtt'], ['de-DE', 'Deutsch', 'de.vtt']], { 'tr.vtt': TR, 'de.vtt': EN }), m = mgr(c), o = await m.inspectMedia({ url: s.url + '/yayin.m3u8', headers: {} }); assert.deepEqual(o.subtitles, ['tr', 'de-DE']);
  const al = async (media) => { const it = await indir(m, s, media, { allowDuplicate: true }); ok(it); return [it.subs, it.extras && it.extras.map((f) => path.basename(f).replace(/^.*?(\.\w+)$/, '$1'))]; };
  assert.deepEqual(await al({ subs: 'de-DE' }), [[{ lang: 'de', auto: false }], ['.srt']]); assert.deepEqual(await al({ subs: '' }), [undefined, undefined]); assert.deepEqual(await al({ quality: 'mp3' }), [undefined, undefined]); assert.deepEqual(await al({ subs: 'auto' }), [[{ lang: 'tr', auto: false }], ['.srt']]);
}, 80000);
t('A10 yandaki yabancı .srt dosyasının üstüne yazılmıyor', async (c) => {
  const s = await sun(c, [['tr', 'Türkçe', 'tr.vtt']], { 'tr.vtt': TR }), m = mgr(c), d = path.join(m.settings.baseDir, 'Video'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'yayin.srt'), 'benim'); const it = await indir(m, s); ok(it); assert.equal(fs.readFileSync(path.join(d, 'yayin.srt'), 'utf8'), 'benim'); assert.deepEqual(it.extras.map((f) => path.basename(f)), ['yayin (2).srt']);
}, 40000);
t('A11 eklenti çalışmasa da altyazı iniyor, hatası videoyu düşürmüyor', async (c) => {
  const s = await sun(c, [['tr', 'Türkçe', 'tr.vtt']], { 'tr.vtt': TR }), m = mgr(c); m.tools.plugins = () => null; const it = await indir(m, s); ok(it); assert.deepEqual([it.subs, dosya(m).length], [[{ lang: 'tr', auto: false }], 2]);
  const k = await sun(c, [['tr', 'Türkçe', 'tr.vtt']], { 'tr.vtt': (q, r) => { r.writeHead(404); r.end(); } }), i2 = await indir(m, k); ok(i2); assert.deepEqual(i2.subs, []);
}, 60000);
t('A12 sitenin altyazı listesi okunamasa da video açılıyor ve iniyor', async (c) => {
  let sy; const s = await yayin(c, { route: (q, r) => (q.url === '/deneme/a' ? ver(r, sy, 'application/json') : false) }), m = mgr(c); site(m); sy = JSON.stringify({ ...JSON.parse(sayfa(s, {}, {})), ayri: true }); const o = await m.inspectMedia({ url: s.url + '/deneme/a', headers: {} }); assert.deepEqual([o.title, o.heights.length, o.subtitles], ['Deneme', 1, []]); assert.ok(s.hits.includes('/deneme/a/yok'), 'liste hiç istenmedi');
  const it = await bitti(m, m.add({ url: s.url + '/deneme/a', kind: 'media', media: {} })); ok(it); assert.deepEqual([it.subs, dosya(m)], [[], ['Video/Deneme.mp4']]);
}, 40000);
hazirla().then(() => go(4));
