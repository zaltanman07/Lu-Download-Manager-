'use strict';
// Videonun üzerine gelince sağ üstte küçük bir indirme düğmesi gösterir.
(() => {
  let host = null, btn, current = null, hide;
  function make() {
    host = document.createElement('div'); host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:none';
    const r = host.attachShadow({ mode: 'closed' });
    r.innerHTML = '<style>button{all:initial;font:600 13px system-ui,sans-serif;color:#f6f1f0;background:#0d0b0bee;border-radius:9px;padding:7px 12px 7px 9px;display:flex;gap:7px;align-items:center;cursor:pointer}button:hover{background:#221d1d}button:focus-visible{outline:2px solid #e8212e}</style><button><svg width="17" height="17" viewBox="0 0 64 64" fill="none" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 27v14a11 11 0 0 0 11 11h18a11 11 0 0 0 11-11V27" stroke="#f6f1f0"/><path d="M32 9v26M22.5 26.5 32 36l9.5-9.5" stroke="#e8212e"/></svg><span>Videoyu indir</span></button>';
    btn = r.querySelector('button'); const label = r.querySelector('span');
    btn.addEventListener('click', async (e) => {
      if (!e.isTrusted) return;
      e.preventDefault(); e.stopPropagation();
      const ok = await chrome.runtime.sendMessage({ t: 'video', src: current && (current.currentSrc || current.src) }).catch(() => null);
      label.textContent = ok ? 'Gönderildi' : 'Lu Downloader açık değil'; setTimeout(() => { label.textContent = 'Videoyu indir'; }, 2500);
    });
    host.addEventListener('mouseenter', () => clearTimeout(hide)); document.documentElement.append(host);
  }
  document.addEventListener('mousemove', (e) => {
    if (host && e.composedPath().includes(host)) return;
    // Oynatıcı katmanları videonun üstünü örttüğü için konumla ara.
    const v = [...document.getElementsByTagName('video')].find((x) => { const b = x.getBoundingClientRect(); return b.width > 200 && b.height > 110 && e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom; });
    if (!v) { if (host && current) { current = null; clearTimeout(hide); hide = setTimeout(() => { host.style.display = 'none'; }, 500); } return; }
    if (!host) make();
    current = v; const b = v.getBoundingClientRect(); clearTimeout(hide);
    host.style.display = 'block'; host.style.top = Math.max(8, b.top + 10) + 'px'; host.style.left = Math.max(8, Math.min(innerWidth, b.right) - 146) + 'px';
    hide = setTimeout(() => { host.style.display = 'none'; }, 3000);
  }, { passive: true });
})();
