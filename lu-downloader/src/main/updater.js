'use strict';
const { app } = require('electron');
const { autoUpdater } = require('electron-updater');

const FEED = { provider: 'github', owner: 'zaltanman07', repo: 'Lu-Download-Manager-' };

/**
 * GitHub'da yayınlanan sürümlerle otomatik güncelleme. Depo herkese açıkken anahtar gerekmez;
 * gizliyse kullanıcının verdiği salt okunur anahtarla okunur.
 * Durum: off | idle | checking | none | downloading | ready | manual | error
 */
class Updater {
  constructor({ token, onChange }) {
    this.token = token; this.onChange = onChange; this.state = { status: 'off' };
    this.portable = !!process.env.PORTABLE_EXECUTABLE_DIR;
    const test = process.env.LU_UPDATE_URL;
    this.testUrl = /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(test || '') ? test : '';
    autoUpdater.logger = null;
    autoUpdater.autoDownload = !this.portable; autoUpdater.autoInstallOnAppQuit = !this.portable;
    autoUpdater.on('update-available', (i) => { this.retry = false; this.set({ status: this.portable ? 'manual' : 'downloading', version: i.version, percent: 0 }); });
    autoUpdater.on('update-not-available', () => this.set({ status: 'none' }));
    autoUpdater.on('download-progress', (p) => this.set({ ...this.state, status: 'downloading', percent: Math.floor(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => this.set({ status: 'ready', version: i.version }));
    autoUpdater.on('error', (e) => this.retry || this.set({ status: 'error', code: /401|403|bad credentials/i.test(e.message) ? 'updateAuth' : /404|no published|latest\.yml/i.test(e.message) ? 'updateNone' : 'updateNet' }));
    this.reset();
  }
  set(s) { this.state = s; this.onChange(s); }
  get enabled() { return app.isPackaged && process.platform !== 'darwin'; }
  reset() { if (this.state.status !== 'ready') this.set({ status: this.enabled ? 'idle' : 'off' }); }
  async check() {
    if (!this.enabled || ['checking', 'downloading', 'ready'].includes(this.state.status)) return;
    this.set({ status: 'checking' });
    const token = this.token(), feeds = this.testUrl ? [{ provider: 'generic', url: this.testUrl }] : token ? [FEED, { ...FEED, private: true, token }] : [FEED];
    while (feeds.length) {
      autoUpdater.setFeedURL(feeds.shift()); this.retry = feeds.length > 0;
      const ok = await autoUpdater.checkForUpdates().then(() => true, () => false); // ayrıntı 'error' olayında
      this.retry = false;
      if (ok) return;
    }
  }
  install() { autoUpdater.quitAndInstall(true, true); }
}
module.exports = { Updater };
