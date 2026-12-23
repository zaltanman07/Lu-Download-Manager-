'use strict';
// YouTube'un imza kodu gerçek uygulamada: yt-dlp, sitenin oynatıcı kodunu uygulamanın kendi Node'uyla çözebiliyor mu?
// YouTube bu denemelerin koştuğu makinelere videoyu vermediğinden ("bot değilim" denetimi) çözme adımı tek başına, denemeye özel bir yt-dlp eklentisiyle çalıştırılır.
const { _electron } = require('playwright'), assert = require('assert'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const SABIT = 'e03ac44d', adres = (p) => `https://www.youtube.com/s/player/${p}/player_ias.vflset/en_US/base.js`; // SABIT: 2026 Aralık'ın oynatıcısı
const EKLENTI = `import json
import time

from yt_dlp.extractor.common import InfoExtractor
from yt_dlp.extractor.youtube.jsc._director import initialize_jsc_director
from yt_dlp.extractor.youtube.jsc.provider import JsChallengeRequest, JsChallengeType, NChallengeInput, SigChallengeInput


class LuCozIE(InfoExtractor):
    _VALID_URL = r'https?://127\\.0\\.0\\.1:\\d+/coz/(?P<id>\\w+)'

    def _real_extract(self, url):
        ie, t = self._downloader.get_info_extractor('Youtube'), time.time()
        player = '${adres('%s')}' % self._match_id(url)
        out = initialize_jsc_director(ie).bulk_solve([
            JsChallengeRequest(JsChallengeType.N, NChallengeInput(player, ['ZdZIqFPQK-Ty8wId', 'BpcXMpWzEE_kq2Dk3yB'])),
            JsChallengeRequest(JsChallengeType.SIG, SigChallengeInput(player, [''.join(map(chr, range(33, 123)))]))])
        return {'id': 'coz', 'title': json.dumps([{r.type.value: list(a.output.results.values()) for r, a in out}, time.time() - t]), 'url': url + '.mp4', 'ext': 'mp4'}
`;
(async () => {
  const al = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); };
  let bugun; try { bugun = /player\\?\/(\w{8})\\?\//.exec(await al('https://www.youtube.com/iframe_api'))[1]; await al(adres(SABIT)); } catch (e) { console.log('ATLANDI: YouTube\'a ulaşılamadı,', e.message); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-youtube-')), v = path.join(root, 'v ğüş'), arac = path.join(v, 'araclar'), ek = path.join(arac, 'eklenti', 'deneme', 'yt_dlp_plugins', 'extractor');
  fs.mkdirSync(ek, { recursive: true }); fs.writeFileSync(path.join(ek, 'lucoz.py'), EKLENTI); if (process.env.LU_ARACLAR) for (const f of fs.readdirSync(process.env.LU_ARACLAR)) if (/^yt-dlp/.test(f)) fs.copyFileSync(path.join(process.env.LU_ARACLAR, f), path.join(arac, f));
  const site = http.createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<title>x</title>'); }); await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const env = { ...process.env, LU_DATA: v, LU_DOWNLOADS: root }, app = await _electron.launch(process.env.LU_EXE ? { executablePath: process.env.LU_EXE, env } : { executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox'], env });
  let sorun = 0;
  try {
    const w = await app.firstWindow(); await w.waitForSelector('.rail');
    for (const p of new Set([SABIT, bugun])) {
      try {
        const x = await w.evaluate((u) => lu.call('inspect', { url: u }).then((r) => r.title, (e) => 'HATA ' + (e.message || e)), `http://127.0.0.1:${site.address().port}/coz/${p}`); assert.ok(x.startsWith('['), x.slice(0, 400));
        const [{ n, sig }, sn] = JSON.parse(x), harf = new Set(sig && sig[0]); assert.ok(n && sig, 'yt-dlp uygulamanın Node\'uyla çözemedi: ' + x); assert.equal(n.length, 2); for (const y of n) assert.match(y, /^(?!enhanced_except)[\w-]{8,}$/); assert.ok(sig[0].length > 70 && harf.size === sig[0].length && [...harf].every((c) => c >= '!' && c <= 'z') && sig[0] !== String.fromCharCode(...Array.from({ length: 90 }, (_, i) => i + 33)), sig[0]);
        console.log('✓', p, `oynatıcısının imzası çözüldü (${sn.toFixed(1)} sn)`);
      } catch (e) { const bizde = p === SABIT; if (bizde) sorun++; console.log(bizde ? '✗' : 'BİLGİ: yt-dlp bugünkü oynatıcıyı henüz çözemiyor:', p, String(e.message).slice(0, 500)); }
    }
  } finally { await app.evaluate(({ app: a }) => a.quit()).catch(() => {}); await new Promise((r) => setTimeout(r, 1500)); site.close(); }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); console.log(`youtube: ${sorun} sorun`); process.exitCode = sorun ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(1); });
