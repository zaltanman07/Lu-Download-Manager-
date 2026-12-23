'use strict';
// SVG logodan PNG/ICO ve kurulum sihirbazının yan görselini üretir (Playwright gerekir).
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const shot = async (svg, n) => { await p.setViewportSize({ width: n, height: n }); await p.setContent(`<style>*{margin:0}svg{display:block;width:${n}px;height:${n}px}</style>${fs.readFileSync(path.join(root, 'build', svg))}`); return p.screenshot({ omitBackground: true }); };
  fs.writeFileSync(path.join(root, 'build/icon.png'), await shot('logo.svg', 512));
  fs.writeFileSync(path.join(root, 'src/main/tray.png'), await shot('mark.svg', 32));
  fs.writeFileSync(path.join(root, 'src/main/icon.png'), await shot('logo.svg', 256));
  for (const n of [16, 32, 48, 128]) fs.writeFileSync(path.join(root, `extension/icon${n}.png`), await shot(n < 32 ? 'mark.svg' : 'logo.svg', n));
  const sizes = [16, 24, 32, 48, 64, 128, 256], png = []; for (const n of sizes) png.push(await shot('logo.svg', n));
  const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4); let off = head.length;
  sizes.forEach((n, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = n % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(png[i].length, o + 8); head.writeUInt32LE(off, o + 12); off += png[i].length; });
  fs.writeFileSync(path.join(root, 'build/icon.ico'), Buffer.concat([head, ...png]));
  // Kurulum sihirbazının ilk ve son sayfasındaki görsel: 164x314, 24 bit BMP (satırlar alttan üste, 4 bayta tamamlanır)
  const [W, H] = [164, 314], row = Math.ceil((W * 3) / 4) * 4, bmp = Buffer.alloc(54 + row * H); await p.setViewportSize({ width: W, height: H });
  await p.setContent(`<style>*{margin:0}body{width:${W}px;height:${H}px;background:#0d0b0b;display:grid;place-items:center}svg{width:76px;height:76px}</style>${fs.readFileSync(path.join(root, 'build/mark.svg'))}`);
  const rgba = await p.evaluate(async ([src, w, h]) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(i, 0, 0); return [...c.getImageData(0, 0, w, h).data]; }, ['data:image/png;base64,' + (await p.screenshot()).toString('base64'), W, H]);
  bmp.write('BM'); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(W, 18); bmp.writeInt32LE(H, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.writeUInt32LE(row * H, 34);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4, t = 54 + (H - 1 - y) * row + x * 3; bmp[t] = rgba[o + 2]; bmp[t + 1] = rgba[o + 1]; bmp[t + 2] = rgba[o]; }
  fs.writeFileSync(path.join(root, 'build/installerSidebar.bmp'), bmp); await b.close();
})();
