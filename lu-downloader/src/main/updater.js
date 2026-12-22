'use strict';
const { app } = require('electron');
const { autoUpdater } = require('electron-updater');

/**
 * Otomatik güncelleme. Depo gizli olduğu için sürümler, kullanıcının verdiği salt okunur
 * GitHub anahtarıyla okunur. Durum: off | idle | checking | none | downloading | ready | manual | error
 */
class Updater {
  constructor({ token, onChange }) {
    this.token = token; this.onChange = onChange; this.state = { status: 'off' };
    this.portable = !!process.env.PORTABLE_EXECUTABLE_DIR;
    const test = process.env.LU_UPDATE_URL;
    this.testUrl = /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(test || '') ? test : '';
    autoUpdater.logger = null;
    autoUpdater.autoDownload = !this.portable; autoUpdater.autoInstallOnAppQuit = !this.portable;
    autoUpdater.on('update-available', (i) => this.set({ status: this.portable ? 'manual' : 'downloading', version: i.version, percent: 0 }));
    autoUpdater.on('update-not-available', () => this.set({ status: 'none' }));
    autoUpdater.on('download-progress', (p) => this.set({ ...this.state, status: 'downloading', percent: Math.floor(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => this.set({ status: 'ready', version: i.version }));
    autoUpdater.on('error', (e) => this.set({ status: 'error', code: /401|403|bad credentials/i.test(e.message) ? 'updateAuth' : /404|no published|latest\.yml/i.test(e.message) ? 'updateNone' : 'updateNet' }));
    this.reset();
  }
  set(s) { this.state = s; this.onChange(s); }
  get enabled() { return app.isPackaged && process.platform !== 'darwin' && !!(this.testUrl || this.token()); }
  reset() { if (this.state.status !== 'ready') this.set({ status: this.enabled ? 'idle' : 'off' }); }
  async check() {
    if (!this.enabled || ['checking', 'downloading', 'ready'].includes(this.state.status)) return;
    this.set({ status: 'checking' });
    autoUpdater.setFeedURL(this.testUrl ? { provider: 'generic', url: this.testUrl } : { provider: 'github', owner: 'zaltanman07', repo: 'website', private: true, token: this.token() });
    await autoUpdater.checkForUpdates().catch(() => {}); // ayrıntı 'error' olayında
  }
  install() { autoUpdater.quitAndInstall(true, true); }
}
module.exports = { Updater };
