'use strict';
// electron-builder'ın taşınabilir sürüm betiği ayarlardan değiştirilemiyor; paketlemeden önce yerine bizimki konur.
const fs = require('fs'); const path = require('path'); const { createHash } = require('crypto');
const KNOWN = '80fa75cf8cb68f4999eb92afc9f37f8e5b605cb1c3a077821bbc350a9b907a48'; // uyarlanan asıl betik (app-builder-lib 26)
module.exports = async () => {
  const to = path.join(__dirname, '../node_modules/app-builder-lib/templates/nsis/portable.nsi'), ours = fs.readFileSync(path.join(__dirname, 'tasinabilir.nsi')), now = fs.readFileSync(to);
  if (now.equals(ours)) return;
  if (!now.toString().includes('build/tasinabilir.js') && createHash('sha256').update(now.toString().replace(/\r\n/g, '\n')).digest('hex') !== KNOWN) throw new Error('electron-builder\'ın portable.nsi dosyası değişmiş: build/tasinabilir.nsi ona göre gözden geçirilmeli');
  fs.writeFileSync(to, ours);
};
