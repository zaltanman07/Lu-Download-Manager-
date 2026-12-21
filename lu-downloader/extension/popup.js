'use strict';
const $ = (i) => document.getElementById(i), send = (m) => chrome.runtime.sendMessage(m);
const say = (t) => { $('msg').hidden = !t; $('msg').textContent = t; };
const go = async (m) => { (await send(m)) ? window.close() : say('Gönderilemedi. Lu Downloader açık mı?'); };
send({ t: 'state' }).then((s) => {
  if (!s) return say('Bu sayfada kullanılamaz.');
  $('on').checked = s.on; if (!s.app) say('Lu Downloader açık değil. Uygulamayı başlat, sonra tekrar dene.');
  for (const m of s.media.reverse()) {
    const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('b'), i = document.createElement('small');
    n.textContent = m.name || m.url; i.textContent = [m.stream ? 'Akış' : m.type, m.size && !m.stream ? (m.size / 1048576).toFixed(1) + ' MB' : ''].filter(Boolean).join(' · ');
    b.append(n, i); b.onclick = () => go({ t: 'media', m }); li.append(b); $('list').append(li);
  }
});
$('on').onchange = (e) => send({ t: 'toggle', on: e.target.checked }); $('page').onclick = () => go({ t: 'page' }); $('all').onclick = () => go({ t: 'all' });
