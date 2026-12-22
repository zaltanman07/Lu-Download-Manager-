'use strict';
const test = require('node:test'), assert = require('node:assert'); const fs = require('fs'); const path = require('path');
const { server, manager, until, settle } = require('./helpers'); const s = require('../src/core/subs');
const eq = assert.deepStrictEqual, kisa = (t) => s.parse(t).map((c) => [c.from, c.to, c.text]);

test('altyazı biçimleri: VTT, SRT, ASS; biçim işaretleri, eksik boş satır, kayan yazı', () => {
  eq(kisa('WEBVTT\nKind: captions\n\nSTYLE\n::cue { color: red }\n\nNOTE not\n\nbir\n00:01.000 --> 00:03.000 align:start position:0%\n<v Ali>Merhaba <i>ğüş</i> &amp; &lt;b&gt;\n- İkinci satır\n\n01:00:04.500 --> 01:00:06.000\nSon\n'), [[1000, 3000, 'Merhaba <i>ğüş</i> & <b>\n- İkinci satır'], [3604500, 3606000, 'Son']]);
  eq(kisa('\ufeff1\r\n00:00:01,000 --> 00:00:02,000\r\nBir\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n<font color="red">İki</font> {\\an8}üst\r\n3\r\n00:00:05,000 --> 00:00:06,000\r\n42\r\n'), [[1000, 2000, 'Bir'], [3000, 4000, 'İki üst'], [5000, 6000, '42']]);
  eq(kisa('[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:03.00,0:00:04.50,D,,0,0,0,,{\\i1}Selam{\\i0}, dünya\\Nalt\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,İlk\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,{\\p1}m 0 0 l 100 0{\\p0}\n'), [[1000, 2000, 'İlk'], [3000, 4500, 'Selam, dünya\nalt']]);
  // YouTube'un konuşmadan çıkardığı altyazıda her satır iki kez gelir.
  eq(kisa('WEBVTT\n\n00:00:00.160 --> 00:00:01.910 align:start\n \nhello<00:00:00.480><c> and</c><00:00:00.640><c> welcome</c>\n\n00:00:01.910 --> 00:00:01.920 align:start\nhello and welcome\n \n\n00:00:01.920 --> 00:00:03.909 align:start\nhello and welcome\nto<00:00:02.480><c> this</c>\n\n00:00:03.909 --> 00:00:03.919 align:start\nto this\n \n'), [[160, 1910, 'hello and welcome'], [1920, 3909, 'to this']]);
  for (const x of ['', 'merhaba', '<html><body>404</body></html>', '{"a":1}', '\0\0\0']) eq(kisa(x), []);
  assert.ok(s.images(s.parse('WEBVTT\n\n00:00.000 --> 00:05.000\nk.jpg#xywh=0,0,160,90\n\n00:05.000 --> 00:10.000\nk.jpg#xywh=160,0,160,90\n'))); assert.ok(!s.images(s.parse('WEBVTT\n\n00:00.000 --> 00:05.000\nresim.jpg adlı dosya\n\n00:05.000 --> 00:10.000\nburada\n\n00:11.000 --> 00:12.000\nevet\n')));
});

test('dil: kodlar, adlar, dosya adları ve içerikten tanıma', () => {
  const d = { 'tr-TR': 'tr', 'Türkçe [CC]': 'tr', TURKISH: 'tr', film_tur: 'tr', 'English (US)': 'en', eng: 'en', İngilizce: 'en', 'türkçe altyazı': 'tr', Almanca: 'de', 'pt-BR': 'pt', 'zh-Hans': 'zh', en_us: 'en', und: '', Forced: '', Original: '', Default: '', Kapalı: '', Off: '', CC: '', '': '' };
  for (const [k, v] of Object.entries(d)) eq([k, s.langOf(k)], [k, v]);
  eq(s.langOf('Altyazı', 'tur'), 'tr'); eq(s.langOf(null, undefined, 5), '');
  const g = (t) => s.guess([{ text: t }]); eq(g('Bugün hava çok güzel, dışarı çıkalım mı? Şimdi değil ağabey, yağmur yağacak.'), 'tr'); eq(g('I think you should go to the store and buy what it is you want.'), 'en');
  for (const x of ['Ich weiß nicht, was soll es bedeuten, dass ich so traurig bin', 'Mən bilmirəm nə üçün bu gün belə kədərliyəm, sən də bilmirsən, gəl gedək şəhərə', 'Je ne sais pas ce que tu veux dire, mais il faut que nous allions au marché', 'evet', '']) eq([x, g(x)], [x, '']);
  const tr = [{ text: 'Şimdi değil ağabey, yarın dışarı çıkarız belki' }]; eq([s.settle('', tr), s.settle('en', tr), s.settle('de', tr), s.settle('az', tr)], ['tr', 'tr', 'de', 'az']); // sitenin açıkça söylediği dile dokunulmaz
  for (const c of Object.keys(s.CODES)) for (const a of s.aliases(c)) eq([a, s.langOf(a)], [a, s.KNOWN.get(a)]);
});

test('kodlama, kesit ve yazma', () => {
  eq(s.decode(Buffer.from([0xdd, 0x79, 0x69, 0x20, 0xfe, 0x61, 0x6e, 0x73])), 'İyi şans'); eq(s.decode(Buffer.from('ğüş')), 'ğüş'); eq(s.decode(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ğüş', 'utf16le')])), 'ğüş');
  const c = [{ from: 0, to: 1000, text: 'a' }, { from: 1000, to: 3000, text: 'b\nc' }, { from: 3600000, to: 3601001, text: 'd' }]; eq(s.cut(c, 1500, 3600500), [{ from: 0, to: 1500, text: 'b\nc' }, { from: 3598500, to: 3599000, text: 'd' }]);
  eq(s.write(c), '\ufeff1\r\n00:00:00,000 --> 00:00:01,000\r\na\r\n\r\n2\r\n00:00:01,000 --> 00:00:03,000\r\nb\r\nc\r\n\r\n3\r\n01:00:00,000 --> 01:00:01,001\r\nd\r\n'); eq(s.parse(s.write(c)), c);
});

test('1 MB kötü niyetli metin uygulamayı dondurmuyor', () => {
  const k = { '<': '<'.repeat(1e6), '{\\': '{\\'.repeat(5e5), ok: '00:00:01.000 --> 00:00:02.000\n'.repeat(3e4), boşluk: ' '.repeat(1e6), rakam: '1'.repeat(1e6), virgül: 'Dialogue: ' + ','.repeat(1e6), konuşma: ('Dialogue: 0,0:00:01.00,0:00:02.00,' + 'a'.repeat(200) + '\n').repeat(4000), '&': '&'.repeat(1e6), satır: '00:00:01.000 --> 00:00:02.000\n' + 'a\n'.repeat(5e5), kayan: '<00:00:00.480><c>' + '<00:00:'.repeat(15e4), harf: 'ğ'.repeat(1e6), işaret: 'a\u0301'.repeat(5e5), 'boş satır': '\n'.repeat(1e6), 'boşluklu satır': ' \t\n'.repeat(3e5), 'boş satır 2': 'Dialogue:\n' + ' \n'.repeat(5e5), saat: '<00:00' + '0:'.repeat(5e5), ok2: ('00:00:01.000' + ' '.repeat(1e4) + '--\n').repeat(100) };
  for (const [ad, t] of Object.entries(k)) { const t0 = Date.now(), c = s.parse(t); s.langOf(t); s.images(c); s.guess(c.length ? c : [{ text: t }]); s.write(c); const ms = Date.now() - t0; assert.ok(ms < 2500, `${ad}: ${ms} ms`); }
});

test('tarayıcıdan gelen altyazı bilgisi ayıklanıyor', () => {
  eq(s.cleanTracks([{ url: 'https://a.test/x.vtt', lang: 'tr', name: 'Türkçe', cookie: 'a=1', baska: 1 }, { url: 'file:///etc/passwd' }, { url: 'javascript:1' }, null, 5, 'x', { text: 'WEBVTT' }, { url: 'https://a.test/y.vtt', cookie: 'a=1\r\nHost: b', lang: 5, name: {} }, {}]), [{ lang: 'tr', name: 'Türkçe', url: 'https://a.test/x.vtt', cookie: 'a=1' }, { lang: '', name: '', text: 'WEBVTT' }, { lang: '', name: '', url: 'https://a.test/y.vtt' }]);
  for (const x of [null, undefined, 'x', {}, 5]) eq(s.cleanTracks(x), []); eq(s.cleanTracks(Array(50).fill({ url: 'https://a.test/x.vtt' })).length, 12); eq(s.cleanTracks([{ text: 'a'.repeat(6e6) }, { text: 'b' }]).length, 0);
});

const TR = 'WEBVTT\n\n00:00.000 --> 00:03.000\nŞimdi değil, yarın gelirim ağabey\n';
test('düz video dosyasının altyazısı: çerezle iner, çerez diske açık yazılmaz, kapanıp açılınca kaldığı yerden tamamlanır', async () => {
  let kapali = true; const sv = await server({ delay: 25, chunk: 65536, route: (q, r) => { if (!/vtt/.test(q.url)) return false; r.writeHead(kapali ? 503 : q.headers.cookie === 'uye=gizliDeger' && q.headers.referer === 'https://site.test/izle' ? 200 : 403); r.end(TR); return true; } }); let m = manager({ connections: 2 });
  const id = m.add({ url: sv.url + '/Film.mp4', kind: 'http', name: 'Film.mp4', headers: { Referer: 'https://site.test/izle' }, tracks: [{ url: sv.url + '/50%/tr.vtt', name: 'Türkçe', cookie: 'uye=gizliDeger' }, { url: sv.url + '/%FF.vtt', lang: 'de' }] });
  await until(() => m.items.get(id).downloaded > 1e6); await m.close(); const kayit = fs.readFileSync(m.file, 'utf8'); assert.ok(!/gizliDeger|tr\.vtt/.test(kayit), 'çerez açık yazılmış'); kapali = false; sv.delay = 0;
  m = manager({ connections: 2 }, m.root); const it = await settle(m, id); eq(it.status, 'completed'); await until(() => it.subs); eq(it.subs, [{ lang: 'tr' }]); const f = it.path.replace(/\.mp4$/, '.srt'); eq(it.extras, [f]); eq(s.parse(fs.readFileSync(f, 'utf8'))[0].text, 'Şimdi değil, yarın gelirim ağabey'); eq([it.tracks, it.texts], [undefined, undefined]); eq(path.basename(path.dirname(f)), 'Video'); await m.close(); sv.close();
});

test('bağlantı yenilenince tarayıcının yeni gördüğü altyazı da alınıyor', async () => {
  const sv = await server({ delay: 20, route: (q, r) => { if (!/vtt/.test(q.url)) return false; r.writeHead(/yeni/.test(q.url) ? 200 : 403); r.end(TR); return true; } }), m = manager({ connections: 2 }), id = m.add({ url: sv.url + '/Film.mp4', kind: 'http', name: 'Film.mp4', tracks: [{ url: sv.url + '/eski.vtt', lang: 'tr' }] });
  await until(() => m.items.get(id).downloaded > 1e6); sv.delay = 0; await m.renew(id, { url: sv.url + '/Film.mp4?yeni', tracks: [{ url: sv.url + '/yeni.vtt', lang: 'tr' }] }); const it = await settle(m, id); eq(it.status, 'completed'); await until(() => it.subs); eq(it.subs, [{ lang: 'tr' }]); await m.close(); sv.close();
});

test('altyazı kapalıysa ya da istenen dil yoksa yanına dosya konmuyor; ayarlar ayıklanıyor', async () => {
  const sv = await server({ data: Buffer.alloc(3e5, 1), route: (q, r) => { if (!/vtt/.test(q.url)) return false; r.writeHead(200); r.end('WEBVTT\n\n00:00.000 --> 00:03.000\nIch weiß es nicht, warum\n'); return true; } }), m = manager({ subs: false });
  const al = async (tracks) => { const it = await settle(m, m.add({ url: sv.url + '/Film.mp4', kind: 'http', name: 'Film.mp4', tracks, allowDuplicate: true })); await until(() => !it.tracks && !it.texts); return [it.status, it.subs, it.extras]; };
  eq(await al([{ url: sv.url + '/a.vtt', lang: 'de' }]), ['completed', undefined, undefined]); eq(sv.hits < 4, true); m.setSettings({ subs: true }); eq(await al([{ url: sv.url + '/a.vtt', lang: 'de' }]), ['completed', [], []]);
  m.setSettings({ subLang: 'yok', subLang2: '../x', subsMode: 5 }); eq([m.settings.subLang, m.settings.subLang2, m.settings.subsMode], ['tr', '', 'file']); await m.close(); sv.close();
});
