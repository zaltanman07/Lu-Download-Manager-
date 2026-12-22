'use strict';
// Geçici ölçüm (Windows): büyük dosya yazıldıktan hemen sonra kapatma, ad değiştirme ve internet işareti ne kadar bekletiyor?
const fs = require('fs'), os = require('os'), path = require('path'), { sparse } = require('../src/core/util'), P = fs.promises, MB = 2 ** 20, ms = (t) => +(performance.now() - t).toFixed(1);
(async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-bitis-')), b = Buffer.alloc(MB, 7);
  for (let r = 0; r < 3; r++) for (const mb of [80, 1100]) for (const mode of ['düz', 'seyrek', 'seyrek+önce işaret', 'seyrek+açıkken adlandır']) {
    const f = path.join(d, 'a.lupart'), g = path.join(d, `${r}-${mb}-b.zip`), o = {}, fh = await P.open(f, 'w+'); await fh.truncate(mb * MB); if (mode !== 'düz') await sparse.mark(f);
    const web = async (x) => { const t = performance.now(); await P.writeFile(x + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n'); return ms(t); };
    if (/önce/.test(mode)) o.işaretÖnce = await web(f);
    let t = performance.now(); const N = 16; await Promise.all(Array.from({ length: N }, async (_, k) => { for (let i = 0; i < mb / N - 1; i++) await fh.write(b, 0, MB, Math.floor((k * mb) / N) * MB + i * MB); })); o.yazma = ms(t);
    if (/açıkken/.test(mode)) { t = performance.now(); await P.rename(f, g); o.adlandırma = ms(t); t = performance.now(); await fh.close(); o.kapatma = ms(t); }
    else { t = performance.now(); await fh.close(); o.kapatma = ms(t); t = performance.now(); await P.rename(f, g); o.adlandırma = ms(t); }
    if (!/önce/.test(mode)) o.işaret = await web(g);
    t = performance.now(); const h = await P.open(g, 'r+'); o.açma = ms(t); t = performance.now(); await h.datasync(); o.işleme = ms(t); await h.close();
    console.log(mb, 'MB', mode.padEnd(24), JSON.stringify(o), /önce/.test(mode) ? 'işaret duruyor: ' + fs.existsSync(g + ':Zone.Identifier') : ''); fs.rmSync(g, { force: true, maxRetries: 10 }); await new Promise((x) => setTimeout(x, 500));
  }
  fs.rmSync(d, { recursive: true, force: true }); process.exit();
})();
