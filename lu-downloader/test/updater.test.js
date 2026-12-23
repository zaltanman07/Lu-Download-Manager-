'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), Module = require('module'), { EventEmitter } = require('events');

/** updater.js Electron ister: yerine geçenlerle, GitHub'a gitmeden sınanır. */
function make(answers, { token = '', packaged = true, portable = false } = {}) {
  const auto = new EventEmitter(), feeds = [], states = []; let i = 0;
  auto.setFeedURL = (f) => feeds.push(f);
  auto.checkForUpdates = async () => { const a = answers[i++]; if (typeof a === 'string') { const e = new Error(a); auto.emit('error', e); throw e; } auto.emit(a.version ? 'update-available' : 'update-not-available', a); };
  const file = require.resolve('../src/main/updater.js'), load = Module._load; delete require.cache[file];
  Module._load = (id, ...x) => (id === 'electron' ? { app: { isPackaged: packaged } } : id === 'electron-updater' ? { autoUpdater: auto } : load(id, ...x));
  try { const { Updater } = require(file), u = new Updater({ token: () => token, portable, onChange: (s) => states.push(s.status) }); return { u, auto, feeds, states }; } finally { Module._load = load; }
}

test('güncelleme: herkese açık depoda anahtar gerekmiyor, gizliyse anahtarla sürüyor', async () => {
  let x = make([{}]); await x.u.check(); assert.equal(x.u.state.status, 'none'); assert.equal(x.feeds.length, 1); assert.equal(x.feeds[0].private, undefined);
  x = make([{}], { token: 'k'.repeat(30) }); await x.u.check(); assert.equal(x.u.state.status, 'none'); assert.equal(x.feeds.length, 1, 'anahtar varken de önce herkese açık yol denenir');
  x = make(['HttpError: 404', { version: '9.0.0' }], { token: 'k'.repeat(30) }); await x.u.check(); assert.equal(x.u.state.status, 'downloading'); assert.deepEqual(x.feeds.map((f) => !!f.private), [false, true]); assert.ok(!x.states.includes('error'), 'ara hata kullanıcıya gösterilmez');
  x.auto.emit('error', new Error('net::ERR_CONNECTION_RESET')); assert.deepEqual(x.u.state, { status: 'error', code: 'updateNet' }, 'indirme sırasındaki hata gösterilir');
  x = make(['HttpError: 404', 'HttpError: 401'], { token: 'k'.repeat(30) }); await x.u.check(); assert.deepEqual(x.u.state, { status: 'error', code: 'updateAuth' });
  x = make(['HttpError: 404', {}]); await x.u.check(); assert.deepEqual(x.u.state, { status: 'error', code: 'updateNone' }); await x.u.check(); assert.equal(x.u.state.status, 'none', 'hatadan sonra yeniden denetlenebilir');
  x = make([{ version: '9.0.0' }], { portable: true }); assert.deepEqual([x.auto.autoDownload, x.auto.autoInstallOnAppQuit], [false, false]); await x.u.check(); assert.equal(x.u.state.status, 'manual', 'taşınabilir sürüm yalnızca haber verir');
  x = make([{}], { packaged: false }); await x.u.check(); assert.equal(x.u.state.status, 'off'); assert.equal(x.feeds.length, 0);
});
