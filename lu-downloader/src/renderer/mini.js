'use strict';
const $ = (i) => document.getElementById(i);
lu.on((t, d) => { if (t === 'mini') { $('s').textContent = fmtSpeed(d.speed); $('n').textContent = d.active ? `${d.active} ↓` : ''; } });
$('o').onclick = () => lu.call('show'); $('x').onclick = () => lu.call('hideMini');
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'); if (t) lu.call('drop', t); });
