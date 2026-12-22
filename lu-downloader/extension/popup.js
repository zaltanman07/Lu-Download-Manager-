'use strict';
const $ = (i) => document.getElementById(i), T = LuDil.T;
// Hangi sekmenin üstünde açıldı? (?sekme=… yalnızca denemeler içindir)
const tab = (async () => Number(new URLSearchParams(location.search).get('sekme')) || ((await chrome.tabs.query({ active: true, currentWindow: true }))[0] || {}).id)();
const send = async (m) => chrome.runtime.sendMessage({ ...m, tab: await tab }).catch(() => null);
const say = (t) => { $('msg').hidden = !t; $('msg').textContent = T(t); };
const go = async (m) => { const r = await send(m); if (r && !r.error) window.close(); else say(!r ? 'Gönderilemedi. Lu Downloader açık mı?' : r.error === 'empty' ? 'Bu sayfada bağlantı bulunamadı.' : 'Bu sayfada kullanılamaz.'); };
send({ t: 'state' }).then(async (s) => {
  LuDil.lang = (await chrome.storage.local.get('lang')).lang || LuDil.lang;
  document.documentElement.lang = LuDil.lang; for (const e of document.querySelectorAll('[data-t]')) e.textContent = T(e.textContent);
  if (!s) return say('Bu sayfada kullanılamaz.');
  $('on').checked = s.on; $('video').checked = s.video; if (!s.app) say('Lu Downloader açık değil. Uygulamayı başlatıp tekrar dene.');
  const whole = s.media.some((m) => m.master);
  for (const m of s.media.reverse()) {
    if (whole && m.master === false) continue; // tek kalitenin listesi, ana listesi zaten var
    const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('b'), i = document.createElement('small');
    n.textContent = m.name || m.url; b.title = m.url; i.textContent = [m.stream ? T('Akış') + (m.master ? `, ${T('tüm kaliteler')}` : '') : m.type, m.size && !m.stream ? (m.size / 1048576).toFixed(1) + ' MB' : ''].filter(Boolean).join(' · ');
    b.append(n, i); b.onclick = () => go({ t: 'media', m }); li.append(b); $('list').append(li);
  }
});
for (const k of ['on', 'video']) $(k).onchange = (e) => send({ t: 'toggle', k, on: e.target.checked });
$('page').onclick = () => go({ t: 'page' }); $('all').onclick = () => go({ t: 'all' });
