'use strict';
/** Video yakalama için gereken yardımcı programlar; ilk kullanımda indirilir. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { request, readBody } = require('./http');
const { LuError, steady, moveFile } = require('./util');

const YT_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
const YT_FILE = {
  'win32-x64': 'yt-dlp.exe', 'win32-arm64': 'yt-dlp_arm64.exe', 'linux-x64': 'yt-dlp_linux', 'linux-arm64': 'yt-dlp_linux_aarch64',
  'darwin-x64': 'yt-dlp_macos', 'darwin-arm64': 'yt-dlp_macos',
};
const FF_BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/';
const FF_SHA = {
  'win32-x64': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
  'linux-x64': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
  'linux-arm64': '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
  'darwin-x64': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
  'darwin-arm64': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
};
const FP_SHA = {
  'win32-x64': 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d',
  'linux-x64': '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067',
  'linux-arm64': '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8',
  'darwin-x64': 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186',
  'darwin-arm64': 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be',
};

const YT = /^yt-dlp(-[\da-f]{8})?(\.exe)?$/;
const sha256 = (file) => new Promise((ok, no) => { const h = crypto.createHash('sha256'); fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => ok(h.digest('hex'))).on('error', no); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

class Tools {
  constructor({ dir, proxy = () => '', onProgress = () => {} }) {
    this.dir = dir; this.proxy = proxy; this.onProgress = onProgress; this.pending = null;
    this.base = YT_BASE; this.updating = null; this.tried = 0; this.healed = -Infinity;
    const exe = (this.exe = process.platform === 'win32' ? '.exe' : '');
    this.ffmpeg = path.join(dir, 'ffmpeg' + exe);
    this.ffprobe = path.join(dir, 'ffprobe' + exe);
    let all = []; try { all = fs.readdirSync(dir); } catch {}
    // yt-dlp'nin her sürümü kendi adıyla durur, çalışan sürümün üstüne yazılmaz. En yenisi kullanılır, eskiler açılışta silinir.
    const date = (f) => { try { return fs.statSync(path.join(dir, f)).mtimeMs; } catch { return 0; } }, yt = all.filter((f) => YT.test(f)).sort((a, b) => date(b) - date(a));
    this.ytdlp = path.join(dir, yt[0] || 'yt-dlp' + exe);
    // Uygulama aniden kapandıysa geride kalan oturum çerezi dosyaları ve yarım inen araçlar da gider.
    for (const f of [...yt.slice(1), ...all.filter((f) => f.startsWith('oturum-') || f.endsWith('.tmp'))]) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch {} }
    // yt-dlp'nin çalışırken açtığı geçici klasörler: sahibi artık çalışmıyorsa sil.
    fs.readdir(os.tmpdir(), (_e, all = []) => { for (const d of all) { const pid = Number((/^lu-yt-(\d+)-/.exec(d) || [])[1]); if (pid && !alive(pid)) fs.rm(path.join(os.tmpdir(), d), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {}); } });
    // Linux/macOS: sistemde FFmpeg kuruluysa o kullanılır (dağıtıma uygun derlenmiştir).
    this.ffdir = dir;
    if (process.platform !== 'win32') {
      const has = (d) => ['ffmpeg', 'ffprobe'].every((f) => { try { fs.accessSync(path.join(d, f), fs.constants.X_OK); return true; } catch { return false; } });
      const sys = [...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin'].filter((d) => path.isAbsolute(d)).find(has);
      if (sys) { this.ffdir = sys; this.ffmpeg = path.join(sys, 'ffmpeg'); this.ffprobe = path.join(sys, 'ffprobe'); }
    }
  }

  get ready() { return [this.ytdlp, this.ffmpeg, this.ffprobe].every((f) => fs.existsSync(f)); }

  ensure() {
    if (this.ready) return Promise.resolve();
    if (!this.pending) this.pending = this.install().finally(() => { this.pending = null; });
    return this.pending;
  }

  /** yt-dlp eklentisinin klasörü. Paketin (asar) içindeki dosyayı başka program okuyamadığı için dışarı yazılır. */
  plugins() {
    const dir = path.join(this.dir, 'eklenti'), file = path.join(dir, 'lu', 'yt_dlp_plugins', 'postprocessor', 'lu_parca.py'), want = fs.readFileSync(path.join(__dirname, 'parca.py'), 'utf8');
    try { let now = ''; try { now = fs.readFileSync(file, 'utf8'); } catch {} if (now !== want) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, want); } return dir; } catch { return null; }
  }

  key() {
    const k = `${process.platform}-${process.arch}`;
    return k === 'win32-arm64' ? { yt: k, ff: 'win32-x64' } : { yt: k, ff: k };
  }

  async install() {
    const k = this.key();
    if (!YT_FILE[k.yt] || !FF_SHA[k.ff]) throw new LuError('platform', null, { fatal: true });
    await fs.promises.mkdir(this.dir, { recursive: true });
    if (!fs.existsSync(this.ytdlp)) await this.updateYtdlp();
    if (!fs.existsSync(this.ffmpeg)) await this.fetch(`${FF_BASE}ffmpeg-${k.ff}.gz`, this.ffmpeg, FF_SHA[k.ff], 'FFmpeg', true);
    if (!fs.existsSync(this.ffprobe)) await this.fetch(`${FF_BASE}ffprobe-${k.ff}.gz`, this.ffprobe, FP_SHA[k.ff], 'FFprobe', true);
  }

  /**
   * Siteler sık değiştiği için eskiyen yt-dlp videoları bulamaz olur. Son denetimin (dosyanın tarihi) üstünden bu kadar saat geçtiyse
   * yenisine bakar; yeni sürüm kurulduysa true döner.
   */
  async freshen(hours) {
    const age = Date.now() - await fs.promises.stat(this.ytdlp).then((s) => s.mtimeMs, () => 0); // eksiyse saat o zaman ileriymiş
    if (!this.updating && ((age >= 0 && age < hours * 36e5) || steady() - this.tried < 36e5)) return false;
    this.tried = steady(); return this.updateYtdlp();
  }
  /** Son sürüm zaten kuruluysa false döner. */
  updateYtdlp() { return (this.updating ||= this.latest().finally(() => { this.updating = null; })); }
  async latest() {
    const file = YT_FILE[this.key().yt];
    const { res } = await request(this.base + 'SHA2-256SUMS', { proxy: this.proxy, timeout: 10000 });
    if (res.statusCode !== 200) { res.destroy(); throw new LuError('tools', `HTTP ${res.statusCode}`); }
    const line = (await readBody(res, { max: 1e6 })).toString().split('\n').map((l) => l.trim().split(/\s+/)).find((l) => l[1] === file);
    const sha = line ? line[0].toLowerCase() : '', now = new Date();
    if (!/^[\da-f]{64}$/.test(sha)) throw new LuError('tools', 'checksum');
    if ((await sha256(this.ytdlp).catch(() => '')) === sha) { await fs.promises.utimes(this.ytdlp, now, now).catch(() => {}); return false; }
    const to = path.join(this.dir, `yt-dlp-${sha.slice(0, 8)}${this.exe}`);
    await this.fetch(this.base + file, to, sha, 'yt-dlp', false);
    if (to !== this.ytdlp && fs.existsSync(this.ytdlp) && !(await this.works(to))) { await fs.promises.rm(to, { force: true }).catch(() => {}); throw new LuError('toolrun', 'yt-dlp', { fatal: true }); } // eskisiyle sürer
    this.ytdlp = to; return true;
  }
  /** Program bu bilgisayarda çalışıyor mu? Antivirüs, özellikle yeni çıkmış olanı, engelleyebiliyor ya da siliyor. */
  works(file, arg = '--version') { return new Promise((ok) => { try { execFile(file, [arg], { windowsHide: true, timeout: 60000, maxBuffer: 1e7 }, (e, out) => ok(!e && /\d/.test(out))); } catch { ok(false); } }); } // sürümünü yazmalı: içi boşalmış dosya sessizce "bitebilir"

  /** Başlatılamayan araç bozulmuşsa (elektrik kesintisi, antivirüsün "temizlemesi") yenisini indirir, saatte en çok bir kez. Sağlamsa ya da yenisi de çalışmıyorsa false döner. */
  async heal() {
    if (steady() - this.healed < 36e5) return false; this.healed = steady();
    if (!(await this.works(this.ytdlp))) return (await this.updateYtdlp()) && this.works(this.ytdlp);
    const own = this.ffdir === this.dir && [this.ffmpeg, this.ffprobe]; if (!own || (await Promise.all(own.map((f) => this.works(f, '-version')))).every(Boolean)) return false;
    for (const f of own) await fs.promises.rm(f, { force: true });
    await this.ensure(); return this.works(this.ffmpeg, '-version');
  }

  async fetch(url, dest, sha, label, gz) {
    const { res } = await request(url, { proxy: this.proxy });
    if (res.statusCode !== 200) { res.destroy(); throw new LuError('tools', `HTTP ${res.statusCode}`); }
    const total = Number(res.headers['content-length']) || 0;
    const hash = crypto.createHash('sha256');
    let got = 0;
    const stall = setTimeout(() => res.destroy(new LuError('timeout')), 30000); // bağlantı koparsa sonsuza dek bekleme
    const meter = new Transform({ transform: (c, _e, cb) => { stall.refresh(); hash.update(c); got += c.length; this.onProgress({ label, got, total }); cb(null, c); } });
    const tmp = dest + '.tmp';
    try {
      await pipeline([res, meter, ...(gz ? [zlib.createGunzip()] : []), fs.createWriteStream(tmp, { mode: 0o755, flush: true })]);
      if (hash.digest('hex') !== sha) throw new LuError('checksum', label, { fatal: true });
      await moveFile(tmp, dest).catch((e) => { throw new LuError('toolrun', e.message, { fatal: true }); }); // Windows'ta virüs tarayıcı yeni programı birkaç saniye tutabilir; bitmiyorsa engelliyordur
    } finally {
      clearTimeout(stall); await fs.promises.rm(tmp, { force: true });
      this.onProgress({ label, done: true });
    }
  }
}

module.exports = { Tools };
