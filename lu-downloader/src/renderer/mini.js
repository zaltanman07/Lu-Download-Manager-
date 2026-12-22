'use strict';
const $ = (i) => document.getElementById(i);
lu.on((t, d) => { if (t === 'mini') { if (d.locale !== LANG || !$('o').title) { LANG = document.documentElement.lang = d.locale; for (const [id, x] of [['o', 'Aç'], ['x', 'Kapat']]) { $(id).title = T(x); $(id).setAttribute('aria-label', T(x)); } } $('s').textContent = fmtSpeed(d.speed); $('n').textContent = d.active ? `${d.active} ↓` : ''; } });
$('o').onclick = () => lu.call('show'); $('x').onclick = () => lu.call('hideMini');
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'); if (t) lu.call('drop', t); });
