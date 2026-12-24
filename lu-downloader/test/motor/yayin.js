'use strict';
// Video denemelerinin ortak bölümü: gerçek yt-dlp ve FFmpeg ile yerel yayınlar. LU_ARACLAR: araçların durduğu klasör
const { until, fs, tmp, manager } = require('./ortak'); const os = require('os'); const crypto = require('crypto'); const assert = require('assert'); const http = require('http'); const path = require('path'); const { execFileSync } = require('child_process');
const { spawnSync } = require('child_process'); const { Tools } = require('../../src/core/tools');
const HAVUZ = process.env.LU_ARACLAR || path.join(os.tmpdir(), 'lu-araclar'), Y = tmp('lu-yayin-'); let tools; // araçlar bir kez, uygulamanın kendi yoluyla iner
/** Yerel yayınlar: şifreli HLS (720 ve 360, ayrı ses, altyazı), DASH ve düz MP4; 12 saniye. uzun: çok parçalı yayın da hazırlansın. */
async function hazirla({ uzun = false } = {}) {
  tools = new Tools({ dir: HAVUZ }); if (!tools.ready) { const t0 = Date.now(); await tools.ensure(); console.log(`araçlar indi (${((Date.now() - t0) / 1000).toFixed(1)} sn)`); }
  const ff = (...a) => { const r = spawnSync(tools.ffmpeg, ['-loglevel', 'error', '-y', ...a], { cwd: Y, encoding: 'utf8' }); if (r.status) throw new Error('ffmpeg: ' + (r.stderr || r.error)); };
  const w = (n, x) => fs.writeFileSync(path.join(Y, n), x), hls = (n) => ['-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename', n + '-%02d.ts', n + '.m3u8'];
  w('gizli.key', crypto.randomBytes(16)); w('anahtar.txt', 'gizli.key\ngizli.key\n' + '0'.repeat(32) + '\n');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=12', '-f', 'lavfi', '-i', 'sine=d=12', '-filter_complex', '[0]noise=alls=12:allf=t,split[a][b];[b]scale=640:360[c]', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '50', '-sc_threshold', '0',
    '-map', '[a]', '-map', '[c]', '-map', '1', '-b:v:0', '1900k', '-maxrate:v:0', '1900k', '-bufsize:v:0', '1900k', '-b:v:1', '600k', '-maxrate:v:1', '600k', '-bufsize:v:1', '600k', '-c:a', 'aac', '-b:a', '70k', 'hepsi.mkv');
  ff('-i', 'hepsi.mkv', '-map', '0:0', '-c', 'copy', '-hls_key_info_file', 'anahtar.txt', ...hls('v720'), '-map', '0:1', '-c', 'copy', '-hls_key_info_file', 'anahtar.txt', ...hls('v360'), '-map', '0:2', '-c', 'copy', ...hls('ses'));
  ff('-i', 'hepsi.mkv', '-map', '0:0', '-map', '0:2', '-c', 'copy', '-movflags', '+faststart', 'film.mp4'); ff('-i', 'hepsi.mkv', '-map', '0:2', 'yalniz.mp3'); ff('-i', 'hepsi.mkv', '-map', '0', '-c', 'copy', '-f', 'dash', '-seg_duration', '2', '-use_timeline', '1', '-adaptation_sets', 'id=0,streams=v id=1,streams=a', 'dash.mpd');
  // Çok parçalı yayın: 60 saniye, 3 karelik 500 parça
  if (uzun) ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=60', '-vf', 'noise=alls=60:allf=t', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '3', '-keyint_min', '3', '-sc_threshold', '0', '-b:v', '9M', '-maxrate', '9M', '-bufsize', '3M', '-f', 'hls', '-hls_time', '0.12', '-hls_playlist_type', 'vod', '-hls_segment_filename', 'cok-%03d.ts', 'cok.m3u8');
  if (uzun) ff('-f', 'lavfi', '-i', 'sine=d=60', '-c:a', 'aac', '-f', 'hls', '-hls_time', '0.12', '-hls_playlist_type', 'vod', '-hls_segment_filename', 'cos-%03d.ts', 'cos.m3u8');
  w('alt.vtt', 'WEBVTT\n\n00:00.000 --> 00:03.000\nMerhaba ğüş\n\n00:04.000 --> 00:06.000\nİkinci satır\n'); w('alt.m3u8', '#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:12,\nalt.vtt\n#EXT-X-ENDLIST\n');
  const v = (bw, res, c, n) => `#EXT-X-STREAM-INF:BANDWIDTH=${bw},RESOLUTION=${res},CODECS="${c},mp4a.40.2",AUDIO="a",SUBTITLES="s"\n${n}.m3u8\n`;
  w('ana.m3u8', '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Türkçe",LANGUAGE="tr",DEFAULT=YES,AUTOSELECT=YES,URI="ses.m3u8"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Türkçe",LANGUAGE="tr",URI="alt.m3u8"\n' + v(2000000, '1280x720', 'avc1.64001f', 'v720') + v(700000, '640x360', 'avc1.64001e', 'v360'));
}
const TYPE = { m3u8: 'application/vnd.apple.mpegurl', mpd: 'application/dash+xml', ts: 'video/mp2t', m4s: 'video/iso.segment', mp4: 'video/mp4', mp3: 'audio/mpeg', vtt: 'text/vtt', key: 'application/octet-stream' };
async function yayin(clean, o = {}) {
  const st = { hits: [], ...o }; const s = http.createServer((q, r) => { const u = q.url.split('?')[0]; st.hits.push(u); if (st.route && st.route(q, r)) return; const f = path.join(Y, path.basename(u)); const h = { 'Content-Type': TYPE[u.split('.').pop()] || 'text/html' };
    setTimeout(() => { if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } const b = fs.readFileSync(f), m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); if (m) { const a = +m[1], e = m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1; if (a >= b.length) { r.writeHead(416, { 'Content-Range': `bytes */${b.length}` }); return r.end(); } r.writeHead(206, { ...h, 'Content-Range': `bytes ${a}-${e}/${b.length}`, 'Content-Length': e - a + 1 }); return r.end(b.subarray(a, e + 1)); } r.writeHead(200, { ...h, 'Content-Length': b.length, 'Accept-Ranges': 'bytes' }); r.end(b); }, st.delay && /\.(ts|m4s)$/.test(u) ? st.delay * (st.mix ? 0.3 + Math.random() * 1.4 : 1) : 0); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); st.url = 'http://127.0.0.1:' + s.address().port; clean(() => { s.closeAllConnections(); s.close(); }); st.srv = s; return st;
}
function mgr(clean, s, dir) {
  const root = dir || tmp('lu-'), own = path.join(root, 'data', 'araclar'); fs.mkdirSync(own, { recursive: true });
  for (const f of fs.readdirSync(HAVUZ)) if (!fs.existsSync(path.join(own, f))) { try { fs.linkSync(path.join(HAVUZ, f), path.join(own, f)); } catch { fs.copyFileSync(path.join(HAVUZ, f), path.join(own, f)); } }
  const m = manager(s, root); m.tools.base = 'http://127.0.0.1:9/'; clean(async () => { await m.close(); if (!dir) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 }); }); return m;
}
/** İndirme bitti, görevi kapandı, dosyası diske işlendi: canlı yayının ham kaydı ve videonun çerezi ancak o zaman silinir. */
const bitti = (m, id, ms = 60000) => until(() => ['completed', 'error'].includes(m.items.get(id).status) && !m.tasks.has(id) && !m.unsure.has(id), ms).then(() => m.items.get(id));
const bak = (f) => { const j = JSON.parse(execFileSync(tools.ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,height:format=duration', '-of', 'json', f])); return { tur: j.streams.map((s) => s.codec_type), kod: j.streams.map((s) => s.codec_name), h: (j.streams.find((s) => s.height) || {}).height, sure: Number(j.format.duration) }; };
const dosya = (m) => fs.readdirSync(m.settings.baseDir, { recursive: true }).filter((f) => !fs.statSync(path.join(m.settings.baseDir, f)).isDirectory() || f.endsWith('.lupart')).map((f) => f.split(path.sep).join('/'));
const ok = (it) => assert.equal(it.status, 'completed', JSON.stringify(it.error));

/** Bütün video karelerinin zamanı eşit aralıkla artıyorsa eksik, çift ya da yeri değişmiş parça yoktur. */
function kareler(f, n) {
  const z = execFileSync(tools.ffprobe, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', f], { encoding: 'utf8', maxBuffer: 64e6 }).split('\n').map(parseFloat).filter((x) => x >= 0).sort((a, b) => a - b);
  if (n) assert.equal(z.length, n, `${z.length} kare`); z.forEach((x, i) => { if (i && Math.abs(x - z[i - 1] - 0.04) > 0.003) throw new Error(`${i}. karede atlama: ${z[i - 1]} → ${x}`); }); return z.length;
}
/** Canlı yayın: kayan listeli HLS, saniyede 30 parça (3,6 sn görüntü) ilerler; izleyen yokken durur, yoksa 500 parçası yavaş makinede denemeden önce biter. İstemcinin almadığı parça listeden düşmez. ses: sesi ayrı gelsin. kop: bütün istekler kopar; son: yeni parça gelmez, bitti: yayın sona erer. */
async function canli(clean, { ses } = {}) {
  const alinan = { cok: 0, cos: 0 }, st = await yayin(clean, { parca: [], route: (q, r) => {
    const f = path.basename(q.url.split('?')[0]), m = /^(cok|cos)-(\d+)\.ts$/.exec(f), l = /^canli-(cok|cos)\.m3u8$/.exec(f); if (st.kop) { q.socket.destroy(); return true; } if (m) { st.parca.push(f); alinan[m[1]] = Number(m[2]); return false; }
    if (f !== 'canli.m3u8' && !l) return false; const z = Date.now(); if (!st.t0) { st.t0 = st.bakis = z; st.akan = 0; } if (!st.dur) st.akan += Math.min(z - st.bakis, 1500); st.bakis = z; r.writeHead(200, { 'Content-Type': TYPE.m3u8 });
    if (!l) { r.end('#EXTM3U\n' + (ses ? '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="tr",DEFAULT=YES,AUTOSELECT=YES,URI="canli-cos.m3u8"\n' : '') + `#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=640x360,CODECS="avc1.42c01e${ses ? ',mp4a.40.2",AUDIO="a' : ''}"\ncanli-cok.m3u8\n`); return true; }
    const n = (st.son = Math.min(st.dur ? st.son : 500, 10 + Math.floor(st.akan * 0.03))), ilk = Math.max(0, Math.min(n - 10, alinan[l[1]]));
    r.end(`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:${ilk}\n` + Array.from({ length: n - ilk }, (_, i) => `#EXTINF:0.12,\n${l[1]}-${String(ilk + i).padStart(3, '0')}.ts\n`).join('') + (st.bitti ? '#EXT-X-ENDLIST\n' : '')); return true;
  } }); return st;
}
process.on('exit', () => { try { fs.rmSync(Y, { recursive: true, force: true }); } catch {} });
module.exports = { hazirla, yayin, canli, mgr, bitti, bak, dosya, ok, kareler, Y, HAVUZ, araclar: () => tools };
