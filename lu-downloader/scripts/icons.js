'use strict';
// SVG logodan PNG/ICO üretir (Playwright gerekir).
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
  fs.writeFileSync(path.join(root, 'build/icon.ico'), Buffer.concat([head, ...png])); await b.close();
})();
