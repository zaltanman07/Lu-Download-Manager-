'use strict';
// Windows'ta sanal disk: USB bellek gibi biçimlenir, takılır, çekilir. diskpart yönetici yetkisi ister.
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function part(...lines) {
  const f = path.join(os.tmpdir(), `lu-dp-${process.pid}-${Date.now()}.txt`); fs.writeFileSync(f, lines.join('\r\n') + '\r\n'); const r = spawnSync('diskpart', ['/s', f], { encoding: 'latin1' }); fs.rmSync(f, { force: true });
  if (r.error || r.status) throw new Error(`diskpart (${lines.at(-1)}): ` + (r.error || r.stdout.trim().split(/\r?\n/).filter(Boolean).slice(-4).join(' | ')));
}
const yonetici = () => process.platform === 'win32' && spawnSync('net', ['session'], { stdio: 'ignore' }).status === 0;
/** tur: exfat, fat32, ntfs. tak(true): yazmaya kapalı. */
function vhd(tur, mb) {
  const harf = [...'RSTUVWXYZ'].find((l) => !fs.existsSync(l + ':\\')), kok = harf + ':\\', dosya = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lu-vhd-'))), 'disk.vhdx') /* kısa yolla (RUNNER~1) verilen diski diskpart sonradan bulamıyor */, sec = `select vdisk file="${dosya}"`, var_ = () => { for (let i = 0; i < 40 && !fs.existsSync(kok); i++) nap(250); return fs.existsSync(kok); };
  part(`create vdisk file="${dosya}" maximum=${mb} type=expandable`, sec, 'attach vdisk', 'convert mbr', 'create partition primary', `format fs=${tur} quick label=LU`, `assign letter=${harf}`); if (!var_()) throw new Error('disk takılmadı');
  const d = {
    kok, cek: () => part(sec, 'detach vdisk'),
    tak(kapali) { part(sec, 'attach vdisk' + (kapali ? ' readonly' : '')); if (!var_()) { part(sec, 'select partition 1', `assign letter=${harf}`); if (!var_()) throw new Error('disk geri takılmadı'); } },
    birak() { try { d.cek(); } catch {} fs.rmSync(path.dirname(dosya), { recursive: true, force: true, maxRetries: 5 }); },
  };
  return d;
}
module.exports = { vhd, yonetici };
