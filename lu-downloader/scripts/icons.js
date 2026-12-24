'use strict';
// SVG logodan PNG/ICO ve kurulum sihirbazının yan görselini üretir (Playwright gerekir).
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..'), svg = (n) => fs.readFileSync(path.join(root, 'build', n), 'utf8'), save = (n, b) => fs.writeFileSync(path.join(root, n), b);
const logo = svg('logo.svg'), mark = svg('mark.svg'), near = logo.replace(/translate\([^)]*\) scale\([^)]*\)/, 'translate(4.5 4.2) scale(.86)'), dark = mark.replace('#f6f1f0', '#2b2424'); // near: küçük boylarda seçilsin diye daha iri, dark: açık renk görev çubuğu için
if (near === logo || dark === mark) throw new Error('logo değişmiş, buradaki ayarı da değiştir');
(async () => {
  const b = await chromium.launch(), p = await b.newPage();
  const shot = async (s, w, h = w, css = `svg{display:block;width:${w}px;height:${h}px}`) => { await p.setViewportSize({ width: w, height: h }); await p.setContent(`<style>*{margin:0}${css}</style>${s}`); return p.screenshot({ omitBackground: true }); };
  const rgba = (png, w, h) => p.evaluate(async ([src, w, h]) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(i, 0, 0); return [...c.getImageData(0, 0, w, h).data]; }, ['data:image/png;base64,' + png.toString('base64'), w, h]);
  /** Alttan üste satırlarla piksel verisi: 4 bayt BGRA ya da 3 bayt BGR (satır 4'ün katına tamamlanır). */
  const rows = (px, w, h, n) => { const row = Math.ceil((w * n) / 4) * 4, o = Buffer.alloc(row * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, t = (h - 1 - y) * row + x * n; o[t] = px[i + 2]; o[t + 1] = px[i + 1]; o[t + 2] = px[i]; if (n === 4) o[t + 3] = px[i + 3]; } return o; };
  const head = (w, h, bits, size) => { const o = Buffer.alloc(40); o.writeUInt32LE(40, 0); o.writeInt32LE(w, 4); o.writeInt32LE(h, 8); o.writeUInt16LE(1, 12); o.writeUInt16LE(bits, 14); o.writeUInt32LE(size, 20); return o; };
  /** Windows'un her ölçeğinde (%100-%300) kendi boyu olsun. 128 ve üstü PNG, küçükler her yerde çizilebilsin diye sıkıştırılmamış. */
  const ico = async (sizes, pick) => {
    const img = []; for (const n of sizes) { const png = await shot(pick(n), n); img.push(n > 64 ? png : Buffer.concat([head(n, n * 2, 32, n * n * 4), rows(await rgba(png, n, n), n, n, 4), Buffer.alloc(Math.ceil(n / 32) * 4 * n)])); }
    const h = Buffer.alloc(6 + 16 * sizes.length); h.writeUInt16LE(1, 2); h.writeUInt16LE(sizes.length, 4); let off = h.length;
    sizes.forEach((n, i) => { const o = 6 + 16 * i; h[o] = h[o + 1] = n % 256; h.writeUInt16LE(1, o + 4); h.writeUInt16LE(32, o + 6); h.writeUInt32LE(img[i].length, o + 8); h.writeUInt32LE(off, o + 12); off += img[i].length; }); return Buffer.concat([h, ...img]);
  };
  save('build/icon.png', await shot(logo, 512)); save('src/main/tray.png', await shot(mark, 32)); save('src/main/icon.png', await shot(logo, 256));
  for (const n of [16, 32, 48, 128]) save(`extension/icon${n}.png`, await shot(n < 64 ? near : logo, n)); // araç çubuğu açık renk de olabilir, zemin hep siyah
  save('build/icon.ico', await ico([16, 20, 24, 32, 40, 48, 64, 128, 256], (n) => (n < 64 ? near : logo)));
  const small = [16, 20, 24, 28, 32, 40, 48]; save('src/main/tray.ico', await ico(small, () => mark)); save('src/main/tray-koyu.ico', await ico(small, () => dark));
  const [w, h] = [164, 314], side = rows(await rgba(await shot(mark, w, h, `body{width:${w}px;height:${h}px;background:#0d0b0b;display:grid;place-items:center}svg{width:76px;height:76px}`), w, h), w, h, 3), bm = Buffer.alloc(14);
  bm.write('BM'); bm.writeUInt32LE(54 + side.length, 2); bm.writeUInt32LE(54, 10); save('build/installerSidebar.bmp', Buffer.concat([bm, head(w, h, 24, side.length), side])); await b.close();
})();
