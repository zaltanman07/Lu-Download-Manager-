'use strict';
// "Herkes için" kurulum: node test/herkes.js KURULUM.exe. Yeni bir Windows hesabı açar, bu yüzden yalnızca GitHub'ın makinesinde çalışır.
// Başka bir kullanıcıda uygulama açıkken üzerine kurulur ve kaldırılır: onun kopyası kapanmalı, listesi kalmalı; güncelleme kurulumu yine herkes için yapmalı.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { randomBytes } = require('crypto'), { spawnSync } = require('child_process');
if (process.platform !== 'win32' || !process.env.CI) { console.log('ATLANDI: herkes için kurulum denemesi yalnızca GitHub makinesinde'); process.exit(0); }
const setup = path.resolve(process.argv[2]), home = path.join(process.env.ProgramFiles, 'Lu Downloader'), exe = path.join(home, 'Lu Downloader.exe'), link = path.join(process.env.ProgramData, 'Microsoft/Windows/Start Menu/Programs/Lu Downloader.lnk'), own = path.join(process.env.LOCALAPPDATA, 'Programs', 'Lu Downloader');
const name = 'lu-herkes', pass = 'Lu-' + randomBytes(4).toString('hex') + 'a1!', user = 'C:\\Users\\' + name, kayit = user + '\\AppData\\Roaming\\Lu Downloader\\bridge.json', cmd = 'C:\\Users\\Public\\lu-herkes.cmd'; // parola 14 harfi geçince Windows soru sorar
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, what, ms = 60000) => { for (const t = Date.now(); ;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error('zaman aşımı: ' + what); await sleep(300); } };
const ps = (s, stdio = 'pipe') => (spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', s], { encoding: 'utf8', stdio, timeout: 120000, env: { ...process.env, LU_P: pass } }).stdout || '').trim(), sn = (t) => ((Date.now() - t) / 1000).toFixed(1) + ' sn';
const owners = () => ps(`Get-CimInstance Win32_Process -Filter "Name='Lu Downloader.exe'" | % { (Invoke-CimMethod $_ GetOwner).User }`).split(/\s+/).filter(Boolean), kept = () => ps("(Get-ItemProperty 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | ? DisplayName -like 'Lu Downloader*').DisplayName");
const left = () => fs.readdirSync(os.tmpdir()).filter((x) => /^ns\w+\.tmp$/.test(x)), old = left();
const install = (...a) => { const t = Date.now(), r = spawnSync(setup, a, { windowsVerbatimArguments: true, timeout: 240000 }); assert.equal(r.status, 0, 'kurulum ' + a.join(' ') + ': ' + r.status); assert.ok(fs.existsSync(exe), 'dosyalar Program Files içinde değil'); return sn(t); };
/** Uygulamayı öteki kullanıcının masaüstündeymiş gibi açar. */
const open = async () => {
  ps(`Start-Process cmd.exe -ArgumentList '/c ${cmd}' -WorkingDirectory 'C:\\' -LoadUserProfile -Credential (New-Object pscredential('${name}', (ConvertTo-SecureString $env:LU_P -AsPlainText -Force)))`, 'ignore'); // açılan uygulama çıktı borusunu tutmasın, yoksa kapanana dek beklenir
  await until(() => fs.existsSync(kayit) && owners().filter((x) => x === name).length > 2, 'öteki kullanıcıda uygulamanın açılması'); await sleep(2000);
};
(async () => {
  assert.equal(spawnSync('net', ['user', name, pass, '/add']).status, 0);
  // Kabuk uygulama kapanana dek bekler: o çıkınca Windows kullanıcının kayıt defterini kapatır
  fs.writeFileSync(cmd, ['@echo off', `set "USERPROFILE=${user}"`, `set "USERNAME=${name}"`, `set "APPDATA=${user}\\AppData\\Roaming"`, `set "LOCALAPPDATA=${user}\\AppData\\Local"`, `set "TEMP=${user}\\AppData\\Local\\Temp"`, `set "TMP=${user}\\AppData\\Local\\Temp"`, `start /wait "" "${exe}"`, ''].join('\r\n'));
  let t = install('/S', '/allusers'); assert.ok(fs.existsSync(link), 'ortak Başlat menüsünde kısayol yok'); assert.match(kept(), /^Lu Downloader/); console.log(`✓ herkes için kuruldu (${t})`);
  await open(); console.log('✓ öteki kullanıcıda açıldı');
  fs.writeFileSync(path.join(home, 'eski.txt'), 'x'); t = install('/S', '/allusers'); assert.deepEqual(owners(), []); assert.equal(fs.existsSync(path.join(home, 'eski.txt')), false); console.log(`✓ öteki kullanıcıda açıkken üzerine kuruldu, onun kopyası kapandı (${t})`);
  t = install('--updated', '/S'); assert.equal(fs.existsSync(own), false, 'güncelleme ikinci bir kopya kurmuş'); assert.match(kept(), /^Lu Downloader[^\n]*$/); console.log(`✓ güncelleme de herkes için kuruldu (${t})`);
  await open(); t = Date.now(); assert.equal(spawnSync(path.join(home, 'Uninstall Lu Downloader.exe'), ['/S', '/allusers']).status, 0); await until(() => !fs.existsSync(home) && !fs.existsSync(link) && kept() === '', 'kaldırma', 240000);
  assert.deepEqual(owners(), []); assert.ok(fs.existsSync(kayit), 'öteki kullanıcının kayıtları silinmiş'); console.log(`✓ öteki kullanıcıda açıkken kaldırıldı, kayıtları duruyor (${sn(t)})`);
  await sleep(3000); assert.deepEqual(left().filter((x) => !old.includes(x)), [], 'geçici klasör kalmış'); console.log('herkes için kurulum: 0 sorun'); spawnSync('net', ['user', name, '/delete']); process.exit(0);
})().catch((e) => { console.error(e); console.log('açık olanlar:', owners(), 'klasör:', fs.existsSync(home) && fs.readdirSync(home).length); process.exit(1); });
