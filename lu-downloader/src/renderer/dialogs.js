'use strict';
const catOpts = (v, auto) => opts([...(auto ? [['', T('Otomatik')]] : []), ...S.meta.categories.map((c) => [c.id, T(c.name)])], v);
const queueOpts = (v) => opts(S.meta.queues.map((q) => [q.id, T(q.name)]), v);
/** Dil kodunun arayüz dilindeki adı: tr -> Türkçe */
const langName = (k) => { try { return new Intl.DisplayNames([LANG], { type: 'language' }).of(k); } catch { return k || T('Dili belirsiz'); } };
/** Altyazı seçimi. Ayarlarda açıksa varsayılan, oradaki dillerdir. */
const subOpts = (list = []) => { const s = S.meta.settings, own = [...new Set([s.subLang, s.subLang2])].filter(Boolean); return opts([...(s.subs ? [['auto', `${T('Otomatik')} (${own.map(langName).join(', ')})`]] : []), ['', T('Yok')], ...list.map((k) => [k, langName(k)])], s.subs ? 'auto' : ''); };
const val = (r, n) => $(`[name=${n}]`, r)?.value.trim() ?? '';
let addOpen = null;

/** Tek pencere her şeyi karşılar: bir dosya, bir video ya da yüzlerce bağlantı. */
function addDialog({ links = [], headers = {}, name = '', kind } = {}) {
  if (addOpen) { if (links.length) addOpen.append(links, headers); return; }
  const d = modal({
    title: T('Yeni indirme'), wide: true, cls: 'add',
    body: `${field('Bağlantılar', `<textarea name="links" rows="${links.length > 1 ? 4 : 3}" spellcheck="false">${esc(links.join('\n'))}</textarea>`, 'Her satıra bir bağlantı. Kalıp da yazabilirsin: site.com/foto[01-20].jpg')}<div class="res body" style="padding:0;overflow:visible"></div>`,
    foot: `<span class="sub"></span><button class="btn later" disabled>${T('Sonra indir')}</button><button class="btn red go" disabled>${T('İndir')}</button>`,
    onClose: () => { addOpen = null; seq++; dropEarly(); },
  });
  const el = d.el, ta = $('textarea', el), res = $('.res', el), go = $('.go', el), later = $('.later', el), note = $('footer .sub', el);
  let seq = 0, mode = null, rows = [], timer, forced = kind, info = {}, sending = false, early = null;
  /** Her bağlantı kendi sayfasının bilgisiyle istenir: pencere açıkken tarayıcıda başka sayfadan da indirme gelebilir. */
  const own = new Map(links.map((u) => [u, headers])), from = (u) => own.get(u) || headers;
  /** Dosya, pencere açıkken arkada inmeye başlar; vazgeçilirse silinir. */
  const dropEarly = () => { if (early) call('dropEarly', early); early = null; };
  const startEarly = async (url, my) => { const id = await lu.call('early', url, from(url)).catch(() => null); if (my === seq) early = id; else if (id) call('dropEarly', id); };
  const setGo = (on, t) => { go.disabled = later.disabled = !on; go.textContent = T(t || 'İndir'); go.classList.toggle('red', t !== 'Ayrı indir'); };

  const common = (multi, ref = headers.Referer) => `<div class="g2">${field('Kategori', `<select name="cat">${catOpts('', true)}</select>`)}${field('Kuyruk', `<select name="queue">${queueOpts('main')}</select>`)}</div>
    ${field('Klasör', `<div class="inl"><input name="dir" placeholder="${T('Otomatik')}" readonly><button type="button" class="btn dir">${T('Seç')}</button></div>`)}
    <details><summary>${T('Gelişmiş')}</summary><div class="g2">${field('Bağlantı sayısı', `<input name="conn" type="number" min="1" max="32" placeholder="${S.meta.settings.autoConnections ? T('Otomatik') : S.meta.settings.connections}">`)}${field('Hız sınırı (KB/sn)', `<input name="limit" type="number" min="1" placeholder="${T('Sınırsız')}">`)}</div>
    ${field('Referans sayfa', `<input name="ref" value="${esc(ref || '')}">`)}${multi ? '' : field('Doğrulama özeti (MD5 / SHA)', '<input name="sum" spellcheck="false">') + field('Ayna adresler (her satıra bir tane)', '<textarea name="mirrors" rows="2" spellcheck="false"></textarea>')}</details>`;
  /** Bağlantılar değişince bölüm baştan yazılır; kullanıcının seçtikleri (yalnızca o dosyaya özgü ad ve özet, bir de elle değiştirilmemiş referans sayfa dışında) yeniden yerine konur. */
  const kept = {}, keep = () => { for (const k of ['cat', 'queue', 'dir', 'conn', 'limit', 'ref', 'q', 'subs']) { const x = $(`[name=${k}]`, res); if (k === 'ref' && x && x.value === x.defaultValue) delete kept.ref; else if (x) kept[k] = x.value; } const m = $('details', res); if (m) kept.open = m.open; };
  const wire = () => { for (const k in kept) { const x = $(`[name=${k}]`, res); if (x && (x.tagName !== 'SELECT' || [...x.options].some((o) => o.value === kept[k]))) x.value = kept[k]; } $('details', res).open = !!kept.open; const b = $('.dir', res); if (b) b.onclick = async () => { const p = await call('pickDir'); if (p) $('[name=dir]', res).value = p; }; };

  async function parse() {
    dropEarly(); keep(); const my = ++seq, list = (await call('parse', ta.value)) || [];
    if (my !== seq) return;
    note.textContent = note.title = ''; setGo(false);
    if (!list.length) { res.innerHTML = ''; mode = null; return; }
    if (list.length > 1) return many(list);
    const one = { ...list[0], kind: forced || list[0].kind };
    if (one.kind === 'media') return video(one.url, my);
    single(one, my);
  }

  async function single(one, my) {
    mode = 'single'; info = one;
    res.innerHTML = `<div class="info"><div><b>${esc(name || one.name || one.url)}</b><span class="sub st">${T('Bilgi alınıyor')}…</span></div></div>${one.kind === 'torrent' ? '' : field('Dosya adı', `<input name="name" value="${esc(name)}">`)}${common(false, from(one.url).Referer)}`;
    wire(); setGo(true);
    if (one.kind !== 'http') { $('.st', res).textContent = one.kind.toUpperCase(); return; }
    const p = await call('probe', one.url, from(one.url), one.kind);
    if (my !== seq || !p) return;
    const st = $('.st', res);
    if (p.error) { st.textContent = errText({ code: p.error, message: p.message }); st.classList.add('bad'); return; }
    $('.info b', res).textContent = name || p.name; const ni = $('[name=name]', res); if (!ni.value) { ni.value = p.name; info.auto = p.name; }
    st.textContent = info.st = [p.size >= 0 ? fmtSize(p.size) : T('Boyut bilinmiyor'), T(p.resumable ? 'parçalı indirme' : 'tek bağlantı')].join(' · ');
    if (!p.half && !/html/.test(p.type || '')) startEarly(one.url, my);
    const cat = S.meta.categories.find((c) => c.id === p.category); if (cat) $('[name=cat]', res).options[0].textContent = `${T('Otomatik')} (${T(cat.name)})`;
    const half = p.half && S.items.get(p.half);
    if (half) {
      $('.info', res).insertAdjacentHTML('afterend', `<div class="half"><span>${T('Bu dosyanın yarım kalmışı var')} (${fmtPct(pct(half) * 100)})</span><button type="button" class="btn red">${T('Kaldığı yerden sürdür')}</button></div>`); setGo(true, 'Ayrı indir');
      const b = $('.half .btn', res); if (document.activeElement === go) b.focus();
      b.onclick = async () => {
        b.disabled = true;
        try { if ((await lu.call('checkRenewal', half.id, one.url, from(one.url))).differ) throw Object.assign(new Error(), { code: 'differs' }); await lu.call('renew', half.id, { url: one.url, headers: from(one.url) }); d.close(); }
        catch (e) { toast(errText(e), { bad: true }); b.disabled = false; }
      };
    }
    if (/\.zip$/i.test(p.name) && p.resumable) {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = T('İçeriğe bak'); $('.info', res).append(b);
      b.onclick = async () => { b.disabled = true; const z = await call('zipList', one.url, from(one.url)); if (!z) { b.disabled = false; return; } if (my !== seq) return; b.remove(); $('.info', res).insertAdjacentHTML('afterend', `<div class="tbl zip" tabindex="0">${z.files.map((f) => `<div><span title="${esc(f.name)}">${esc(f.name)}</span><span class="sub">${fmtSize(f.size)}</span></div>`).join('')}</div>`); };
    }
    if (/html/.test(p.type || '')) {
      st.textContent = info.st = T('Dosya değil, web sayfası. İndirme düğmesi sayfanın içindeyse tarayıcıda aç.');
      const add = (t, run) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = T(t); b.onclick = run; $('.info', res).append(b); };
      add('Tarayıcıda aç', () => { call('openLink', one.url); d.close(); }); add('Sayfadaki videoyu indir', () => { forced = 'media'; parse(); });
    }
  }

  async function video(url, my) {
    mode = null; res.innerHTML = `<div class="info"><span class="sub st" data-tools>${T(S.meta.toolsReady ? 'Video inceleniyor' : 'Video araçları hazırlanıyor')}…</span></div>`;
    let v; try { v = await lu.call('inspect', { url, headers: from(url) }); }
    catch (e) {
      if (my !== seq) return;
      res.innerHTML = `<div class="info"><div><span class="sub bad">${esc(errText(e))}</span>${e.message && e.code === 'media' ? `<small>${esc(e.message)}</small>` : ''}</div></div>`; return;
    }
    if (my !== seq) return;
    const q = (h) => field('Kalite', `<select name="q">${opts([['best', T('En iyi')], ...h, ...(v.silent ? [] : [['mp3', T('Yalnızca ses') + ' (MP3)'], ['m4a', T('Yalnızca ses') + ' (M4A)']])], 'best')}</select>`);
    if (v.playlist) { many(v.entries.map((e) => ({ url: e.url, kind: 'media', name: e.title, size: e.duration ? fmtTime(e.duration) : '' })), v.title, `<div class="g2">${q([2160, 1440, 1080, 720, 480].map((h) => [h, h + 'p']))}${field('Altyazı', `<select name="subs">${subOpts()}</select>`)}</div>`); return; }
    mode = 'video'; info = { url, kind: 'media', title: v.title, fixed: v.fixed };
    res.innerHTML = `<div class="info">${v.thumbnail ? `<img src="${esc(v.thumbnail)}" alt="">` : ''}<div><b>${esc(v.title || url)}</b><span class="sub">${esc([v.uploader, v.live ? T('Canlı yayın') : v.duration ? fmtTime(v.duration) : ''].filter(Boolean).join(' · '))}</span></div></div>
      <div class="g2">${q(v.heights.map((h) => [h.height, `${h.height}p${h.size ? ` (${fmtSize(h.size)})` : ''}`]))}${field('Altyazı', `<select name="subs">${subOpts(v.subtitles)}</select>`)}</div>${common(true, from(url).Referer)}`;
    $('details', res).insertAdjacentHTML('beforeend', `${sw('chapters', 'Bölümleri ekle', false)}${sw('thumb', 'Kapak görselini ekle', false)}<h4>${T('Yalnızca bir kesit indir')}</h4><div class="g2">${field('Başlangıç', '<input name="from" placeholder="0:00">')}${field('Bitiş', '<input name="to" placeholder="1:30">')}</div>`);
    if (v.list) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = T('Oynatma listesinin tamamı'); b.onclick = () => { ta.value = v.list; forced = 'media'; parse(); }; $('.info', res).append(b); }
    wire(); setGo(true);
  }

  function many(list, title = '', extra = '') {
    const off = new Set(rows.filter((r) => !r.on).map((r) => r.url)); mode = 'many'; rows = list.map((r) => ({ ...r, on: !off.has(r.url) })); const refs = [...new Set(rows.map((r) => from(r.url).Referer))];
    res.innerHTML = `<div class="inl"><input name="filter" placeholder="${T('Filtre: uzantı ya da kelime')}" aria-label="${T('Filtre: uzantı ya da kelime')}"><button class="btn tog">${T('Tümü')}</button></div><div class="tbl"></div>${extra}${common(true, refs.length > 1 ? '' : refs[0])}`;
    wire(); const f = $('[name=filter]', res), tbl = $('.tbl', res);
    const shown = () => { const w = fold(f.value).split(/[\s,]+/).filter(Boolean); return rows.map((r, i) => [r, i]).filter(([r]) => !w.length || w.some((x) => fold(r.name + ' ' + r.url).includes(x))); };
    const count = () => { const n = rows.filter((r) => r.on).length; note.textContent = `${n} / ${rows.length} ${T('seçili')}${title ? ' · ' + title : ''}`; note.title = title; setGo(n > 0, 'Seçilenleri indir'); };
    /** Türü yazmıyorsa dosyanın gideceği kategori. */
    const sort = (r) => { if (r.type) return r.type; if (r.kind === 'media' || r.kind === 'torrent') return T(r.kind === 'media' ? 'Video' : 'Torrent'); const e = /\.(\w{1,8})$/.exec(r.name || shortUrl(r.url)), c = e && S.meta.categories.find((x) => x.exts.includes(e[1].toLowerCase())); return c ? T(c.name) : ''; };
    const row = ([r, i]) => `<label title="${esc(r.url)}"><input type="checkbox" data-i="${i}" ${r.on ? 'checked' : ''}><span>${esc(r.name || shortUrl(r.url))}</span><span class="sub">${esc(sort(r))}</span><span class="sub${r.bad ? ' bad' : ''}" title="${esc(r.bad || '')}" data-s="${i}">${esc(r.size || '')}</span></label>`;
    // Binlerce satır her tuşta baştan çizilirse pencere takılır: liste yüzer satırlık bölümlere ayrılır, yalnızca görünen yerin yakınındakiler doldurulur.
    let seen = [];
    const fill = () => { const y = tbl.scrollTop, end = y + tbl.clientHeight; for (const d of $$('[data-p]', tbl).filter((x) => x.offsetTop < end + 600 && x.offsetTop + x.offsetHeight > y - 600)) { const p = d.dataset.p * 100; d.innerHTML = seen.slice(p, p + 100).map(row).join(''); d.style.height = ''; d.removeAttribute('data-p'); } };
    const draw = () => { seen = shown(); tbl.innerHTML = Array.from({ length: Math.ceil(seen.length / 100) }, (_, p) => `<div data-p="${p}" style="height:${Math.min(100, seen.length - p * 100) * 34}px"></div>`).join('') || `<div class="body sub">${T('Dosya bulunamadı')}</div>`; fill(); count(); };
    tbl.onscroll = fill;
    f.oninput = () => { const s = new Set(shown().map(([, i]) => i)); rows.forEach((r, i) => { r.on = s.has(i); }); tbl.scrollTop = 0; draw(); };
    tbl.onchange = (e) => { rows[e.target.dataset.i].on = e.target.checked; count(); };
    $('.tog', res).onclick = () => { const s = shown(), all = s.every(([r]) => r.on); s.forEach(([r]) => { r.on = !all; }); draw(); };
    draw();
    // Ad ve boyutları arka planda, altışar altışar öğren.
    const my = seq, todo = rows.map((r, i) => [r, i]).filter(([r]) => r.kind === 'http').slice(0, 300); let k = 0;
    const work = async () => { while (k < todo.length && my === seq && el.isConnected) { const [r, i] = todo[k++]; const p = await lu.call('probe', r.url, from(r.url), r.kind).catch(() => null); if (!p || my !== seq) continue; if (p.error) { r.size = T('Hatalı'); r.bad = errText({ code: p.error, message: p.message }); } else { r.name = p.name; r.size = p.size >= 0 ? fmtSize(p.size) : '—'; } const c = $(`[data-s="${i}"]`, tbl); if (c) { c.textContent = r.size; c.classList.toggle('bad', !!r.bad); c.title = r.bad || ''; if (r.name) { c.parentElement.children[1].textContent = r.name; c.parentElement.children[2].textContent = sort(r); } } } };
    for (let n = 0; n < 6; n++) work();
  }

  async function submit(paused) {
    if (sending) return; sending = true;
    try { await send(paused); } finally { sending = false; }
  }
  async function send(paused) {
    const ref = $('[name=ref]', res), typed = ref.value !== ref.defaultValue ? { Referer: ref.value.trim() } : {}; // elle yazılan hepsi için geçerlidir
    const c = { category: val(res, 'cat') || undefined, queue: val(res, 'queue'), dir: val(res, 'dir') || undefined, connections: val(res, 'conn'), limitKB: val(res, 'limit'), headers: { ...(mode === 'many' ? headers : from(info.url)), ...typed }, paused };
    const m = { quality: val(res, 'q') || 'best', subs: $('[name=subs]', res) ? val(res, 'subs') : 'auto', from: val(res, 'from'), to: val(res, 'to'), chapters: $('[data-k=chapters]', res)?.checked, thumbnail: $('[data-k=thumb]', res)?.checked };
    if (mode === 'many') {
      const r = await call('addMany', rows.filter((x) => x.on).map((x) => ({ url: x.url, kind: x.kind, ...(own.has(x.url) ? { headers: { ...from(x.url), ...typed } } : {}), ...(x.kind === 'media' ? { name: x.name, media: m } : {}) })), c);
      if (!r) return; toast([`${r.added} ${T('eklendi')}`, r.duplicates && `${r.duplicates} ${T('zaten listede')}`, r.failed && `${r.failed} ${T('eklenemedi')}`].filter(Boolean).join(', ')); return d.close();
    }
    const nm = val(res, 'name');
    const o = mode === 'video' ? { ...c, url: info.url, kind: 'media', name: info.title, keepName: info.fixed, media: m } : { ...c, url: info.url, kind: info.kind, name: nm, keepName: !!nm && nm !== info.auto, early, checksum: val(res, 'sum'), mirrors: val(res, 'mirrors').split('\n').filter(Boolean) };
    try { await lu.call('add', o); d.close(); }
    catch (e) { if (e.code === 'duplicate') { toast(T('Bu bağlantı zaten listende.'), { action: T('Yine de indir'), run: () => call('add', { ...o, allowDuplicate: true }).then((x) => x && d.close()) }); } else toast(errText(e), { bad: true }); }
  }
  go.onclick = () => submit(false); later.onclick = () => submit(true);
  ta.oninput = () => { seq++; go.disabled = later.disabled = true; clearTimeout(timer); // yeni bağlantı okunana dek düğmeler eskisini eklemesin
    timer = setTimeout(() => { forced = kind; name = ''; parse(); }, 350); };
  addOpen = { append: (l, h) => { for (const u of l) own.set(u, h); ta.value = [...new Set([...ta.value.split('\n').filter(Boolean), ...l])].join('\n'); forced = null; name = ''; parse(); },
    early: ([id, got, size]) => { if (id === early && info.st && got > 1023) $('.st', res).textContent = `${info.st} · ${got >= size / 100 && size > 0 ? fmtPct((got / size) * 100) : fmtSize(got)} ${T('indi')}`; } };
  if (links.length) { parse(); go.focus(); }
}
function decodeURIComponent2(u) { try { return decodeURIComponent(u); } catch { return u; } }
/** Adresin sonunda dosya adı varsa yalnızca o: uzun adreste asıl gereken kısım sığmayıp kesilmesin. */
function shortUrl(u) { const t = decodeURIComponent2(u), n = t.replace(/[?#].*/s, '').split('/').pop(); return /\.\w{1,8}$/.test(n) ? n : t; }

const EVERY = () => [[0, T('Kapalı')], [1, T('Her saat')], [6, T('6 saatte bir')], [24, T('Her gün')], [168, T('Her hafta')]];
function grabDialog() {
  const d = modal({ title: T('Site tarayıcı'), body: `<p class="steps">${T('Sitedeki dosyaları bulup toplu indirir.')}</p><div class="projs body" style="padding:0"></div>${field('Sayfa adresi', '<input name="url" placeholder="https://">')}${field('Derinlik', `<select name="depth">${opts([[0, T('Yalnızca bu sayfa')], [1, T('1 alt sayfa düzeyi')], [2, T('2 alt sayfa düzeyi')]], 0)}</select>`)}<div class="g2">${field('Düzenli tara', `<select name="every">${opts(EVERY(), 0)}</select>`, 'Yalnızca yeni dosyaları indirir')}${field('Filtre (isteğe bağlı)', `<input name="filter" placeholder="pdf zip">`)}</div>`, foot: `<span class="sub" data-grab></span><button class="btn red go">${T('Tara')}</button>`, onClose: () => { live = null; lu.call('stopGrab'); } });
  const b = $('.go', d.el), n = $('.sub', d.el); let busy = false;
  const name = () => { b.textContent = T(busy ? 'Durdur' : val(d.el, 'every') === '0' ? 'Tara' : 'Kaydet ve tara'); };
  const run = async () => {
    if (busy) return lu.call('stopGrab');
    let u = val(d.el, 'url'); if (!u) return $('[name=url]', d.el).focus(); if (!/^https?:/i.test(u)) u = 'https://' + u;
    const every = Number(val(d.el, 'every')), filter = val(d.el, 'filter');
    if (every) { const id = await call('saveProject', { url: u, depth: Number(val(d.el, 'depth')), every, filter }); if (id) { await refresh(); $('[name=url]', d.el).value = ''; } return; }
    busy = true; name(); n.textContent = T('Taranıyor') + '…';
    const r = await call('grab', { url: u, depth: Number(val(d.el, 'depth')) }); busy = false; name();
    if (!d.el.isConnected) return;
    if (!r || !r.files.length) { n.textContent = r ? T('Dosya bulunamadı') : ''; return; }
    const w = filter.toLowerCase().split(/[\s,]+/).filter(Boolean), hit = r.files.map((f) => f.url).filter((x) => !w.length || w.some((y) => x.toLowerCase().includes(y)));
    if (!hit.length) { n.textContent = T('Dosya bulunamadı'); return; }
    d.close(); addDialog({ links: hit, headers: { Referer: u } });
  };
  const box = $('.projs', d.el);
  const list = () => { const h = S.meta.projects.length ? `<h4>${T('Kayıtlı taramalar')}</h4>${S.meta.projects.map((p) => `<div class="proj" data-id="${esc(p.id)}"><div><b title="${esc(p.url)}">${esc(p.url)}</b><span class="sub ${p.error ? 'bad' : ''}">${esc(p.error ? errText(p.error) : `${(EVERY().find((x) => x[0] === p.every) || [0, p.every + ' h'])[1]} · ${fmtCount(p.found, 'dosya bulundu')}`)}</span></div><button class="ib" data-run aria-label="${T('Şimdi tara')}" title="${T('Şimdi tara')}">${icon('retry', 16)}</button><button class="ib" data-rm aria-label="${T('Sil')}" title="${T('Sil')}">${icon('x', 16)}</button></div>`).join('')}` : ''; if (box._h === h) return; const at = $$('button', box).indexOf(document.activeElement); box.innerHTML = box._h = h; box.hidden = !h; if (at >= 0) $$('button', box)[at]?.focus(); };
  const refresh = async () => { S.meta = await lu.call('meta'); list(); }; live = list;
  box.onclick = async (e) => { const id = e.target.closest('[data-id]')?.dataset.id; if (!id) return; if (e.target.closest('[data-rm]')) await call('removeProject', id); else if (e.target.closest('[data-run]')) { n.textContent = T('Taranıyor') + '…'; const r = await call('runProject', id); n.textContent = r ? fmtCount(r.added, 'yeni dosya') : ''; } else return; refresh(); };
  $('[name=every]', d.el).onchange = name;
  refresh();
  b.onclick = run;
}

function queueDialog(q) {
  const s = q ? q.schedule : { on: false, from: '02:00', to: '08:00', days: [0, 1, 2, 3, 4, 5, 6] }, order = [1, 2, 3, 4, 5, 6, 0];
  const day = (n) => new Date(2024, 0, 7 + n).toLocaleDateString(LANG, { weekday: 'short' });
  const d = modal({ title: T(q ? 'Kuyruğu düzenle' : 'Yeni kuyruk'), body: `<div class="g2">${field('Ad', `<input name="name" value="${esc(q ? T(q.name) : '')}">`)}${field('Aynı anda (0 = genel ayar)', `<input name="max" type="number" min="0" max="20" value="${q ? q.max : 1}">`)}</div>${sw('on', 'Zamanla', s.on)}<div class="g2">${field('Başlangıç', `<input name="from" type="time" value="${s.from}">`)}${field('Durma', `<input name="to" type="time" value="${s.to}">`)}</div><div class="f"><span>${T('Günler')}</span><div class="days">${order.map((n) => `<label><input type="checkbox" value="${n}" ${s.days.includes(n) ? 'checked' : ''}><span>${day(n)}</span></label>`).join('')}</div></div><p class="note">${T('Dosya bekliyorsa bilgisayar, prizdeyken başlangıç saatine dek uyumaz.')}</p>`, foot: `${q && q.id !== 'main' ? `<button class="btn del" style="margin-right:auto">${T('Kuyruğu sil')}</button>` : ''}<button class="btn" data-close>${T('İptal')}</button><button class="btn red go">${T('Kaydet')}</button>` });
  $('.go', d.el).onclick = async () => { const id = await call('setQueue', { id: q && q.id, active: q ? q.active : true, name: q && val(d.el, 'name') === T(q.name) ? q.name : val(d.el, 'name'), max: val(d.el, 'max'), schedule: { on: $('[data-k=on]', d.el).checked, from: val(d.el, 'from'), to: val(d.el, 'to'), days: $$('.days input:checked', d.el).map((x) => Number(x.value)) } }); if (id) d.close(); };
  const del = $('.del', d.el); if (del) del.onclick = () => { call('removeQueue', q.id); if (S.view === 'q:' + q.id) setView('all'); d.close(); };
}

let renewOpen = null;
/** Bağlantısı ölen indirmeye yenisini verir; dosya aynıysa kaldığı yerden sürer. Açıkken kopyalanan ya da tarayıcıdan gönderilen bağlantıyı kendisi alır. */
function renewDialog(it) {
  if (renewOpen || !it) return;
  const got = it.downloaded > 0 ? [it.size > 0 && `${fmtPct(pct(it) * 100)} ${T('indi')}`, it.size > 0 ? `${fmtSize(it.downloaded)} / ${fmtSize(it.size)}` : fmtSize(it.downloaded)].filter(Boolean).join(' · ') : errText(it.error);
  const d = modal({
    title: T('Yeni bağlantıyla sürdür'),
    body: `<div class="info"><div><b>${esc(it.name)}</b><span class="sub">${esc(got)}</span></div></div>${field('Yeni bağlantı', '<textarea name="url" rows="3" spellcheck="false"></textarea>', it.kind === 'media' ? 'Videoyu tarayıcıda yeniden açıp üstündeki indirme düğmesine bas ya da yeni bağlantısını kopyala. Bu pencere kendiliğinden alır.' : 'Dosyayı tarayıcıda yeniden indir ya da yeni bağlantısını kopyala. Bu pencere kendiliğinden alır.')}<p class="note" role="status"></p>`,
    foot: `${it.referer ? `<button class="btn page" style="margin-right:auto">${T('İndirme sayfasını aç')}</button>` : ''}<button class="btn sep" hidden>${T('Ayrı indir')}</button><button class="btn fresh" hidden>${T('Baştan indir')}</button><button class="btn red go" disabled>${T('Kaldığı yerden sürdür')}</button>`,
    onClose: () => { renewOpen = null; seq++; clearTimeout(timer); lu.call('renewing', null).catch(() => {}); },
  });
  const el = d.el, box = $('[name=url]', el), note = $('.note', el), go = $('.go', el), fresh = $('.fresh', el), sep = $('.sep', el);
  let seq = 0, timer, headers = {}, same = false, sent = null, busy = false;
  const say = (t, cls = '') => { note.textContent = t; note.className = 'note ' + cls; };
  /** Kutudaki bağlantı aynı dosyaya mı gidiyor? Sonucu yazar, düğmeleri ona göre açar. */
  async function check() {
    clearTimeout(timer); const my = ++seq, url = box.value.trim(); same = false; go.hidden = false; go.disabled = fresh.hidden = sep.hidden = true;
    if (!url) { say(''); return false; }
    say(T('Bağlantı denetleniyor') + '…');
    let r; try { r = await lu.call('checkRenewal', it.id, url, headers); } catch (e) { if (my === seq) { say(errText(e), 'bad'); go.disabled = e.code === 'url'; } return false; }
    if (my !== seq) return false;
    if (r.differ) {
      say(r.differ === 'size' && r.size >= 0 ? `${T('Bu başka bir dosya')}: ${fmtSize(r.size)}, ${T('yarım kalan ise')} ${fmtSize(it.size)}` : T('Bu başka bir dosya: içeriği yarım kalanla uyuşmuyor'), 'bad');
      go.hidden = true; fresh.hidden = false; sep.hidden = !sent; return false;
    }
    say(T(it.kind !== 'http' ? 'Dosya, indirme başlarken karşılaştırılır. Başka çıkarsa inen kısım korunur' : r.flat ? 'Aynı dosya. Sunucu ortadan başlatamıyor, inen kısım yeniden gelecek' : 'Aynı dosya, kaldığı yerden sürecek'), 'ok');
    go.disabled = false; same = true; return true;
  }
  async function run(again) {
    if (busy) return; busy = true;
    try { await lu.call('renew', it.id, { url: box.value.trim(), headers, fresh: again }); d.close(); if (sent) toast(`${it.name}: ${T('Kaldığı yerden sürüyor')}`); } catch (e) { toast(errText(e), { bad: true }); } finally { busy = false; }
  }
  go.onclick = async () => { if (same || await check()) run(false); };
  fresh.onclick = () => run(true); sep.onclick = () => { const x = sent; d.close(); addDialog(x); };
  if (it.referer) $('.page', el).onclick = () => call('openPage', it.id);
  box.oninput = () => { seq++; same = false; sent = null; headers = {}; go.disabled = true; clearTimeout(timer); timer = setTimeout(check, 350); };
  renewOpen = {
    /** Kopyalanan bağlantı kutuya yazılır. Tarayıcıdan gönderilen (sent), dosya aynıysa hemen sürdürülür. Bu indirmeye uymayan tür geri çevrilir. */
    take(x, bySite) {
      if (x.links.length !== 1 || (bySite && (it.kind === 'media') !== (x.kind === 'media'))) return false;
      box.value = x.links[0]; headers = x.headers || {}; sent = bySite ? x : null;
      check().then((ok) => { if (ok && bySite) run(false); });
      return true;
    },
  };
  // Panoda işe yarar bir bağlantı zaten varsa kutuya kendisi yazılır; ilgisizse sessizce geçilir.
  (async () => {
    const l = (await lu.call('clipboard').catch(() => [])).filter((x) => x.url !== it.url); await lu.call('renewing', it.id).catch(() => {});
    if (it.kind !== 'http' || l.length !== 1 || !/^https?:/i.test(l[0].url)) return;
    const r = await lu.call('checkRenewal', it.id, l[0].url, {}).catch(() => null);
    if (r && !r.differ && !box.value && renewOpen && el.isConnected) { box.value = l[0].url; check(); }
  })();
}

function propsDialog(it) {
  const http = it.kind === 'http';
  const d = modal({ title: T('Özellikler'), body: `${field('Ad', `<input name="name" value="${esc(it.name)}" ${['downloading', 'verifying'].includes(it.status) ? 'disabled' : ''}>`)}${field('Bağlantı', `<textarea name="url" rows="2" spellcheck="false" ${it.status === 'completed' || it.kind === 'torrent' ? 'readonly' : ''}>${esc(it.url)}</textarea>`)}<div class="g2">${field('Kategori', `<select name="cat">${catOpts(it.category)}</select>`)}${field('Kuyruk', `<select name="queue">${queueOpts(it.queue)}</select>`)}${field('Bağlantı sayısı', `<input name="conn" type="number" min="1" max="32" value="${it.connections || ''}" placeholder="${S.meta.settings.autoConnections ? T('Otomatik') : S.meta.settings.connections}">`)}${field('Hız sınırı (KB/sn)', `<input name="limit" type="number" min="1" value="${it.limitKB || ''}" placeholder="${T('Sınırsız')}">`)}</div>${http ? field('Değişince yeniden indir', `<select name="sync">${opts(EVERY(), it.syncHours || 0)}</select>`) : ''}${http && it.status !== 'completed' ? field('Doğrulama özeti (MD5 / SHA)', `<input name="sum" value="${esc(it.checksum ? it.checksum.value : '')}">`) + field('Ayna adresler (her satıra bir tane)', `<textarea name="mirrors" rows="2">${esc((it.mirrors || []).join('\n'))}</textarea>`) : ''}`, foot: `<button class="btn" data-close>${T('İptal')}</button><button class="btn red go">${T('Kaydet')}</button>` });
  $('.go', d.el).onclick = async () => {
    try {
      const n = val(d.el, 'name'); if (n && n !== it.name) await lu.call('rename', it.id, n);
      const p = { category: val(d.el, 'cat') !== it.category ? val(d.el, 'cat') : undefined, queue: val(d.el, 'queue'), connections: val(d.el, 'conn'), limitKB: val(d.el, 'limit') };
      if (http && it.status !== 'completed') Object.assign(p, { checksum: val(d.el, 'sum'), mirrors: val(d.el, 'mirrors').split('\n').filter(Boolean) });
      if (http && Number(val(d.el, 'sync')) !== (it.syncHours || 0)) p.syncHours = Number(val(d.el, 'sync'));
      if (val(d.el, 'url') !== it.url) p.url = val(d.el, 'url');
      const job = lu.call('update', [it.id], p); await Promise.race([job, new Promise((r) => setTimeout(r, 700))]); d.close(); await job; // büyük dosya başka diske taşınırken pencere beklemez
    } catch (e) { toast(errText(e), { bad: true }); }
  };
}

function statsDialog() {
  const s = S.meta.stats, days = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 13 + i); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; return { d, v: s.days[k] || 0 }; });
  const max = Math.max(1, ...days.map((x) => x.v)), cats = Object.entries(s.cats).sort((a, b) => b[1].b - a[1].b), cm = Math.max(1, ...cats.map((c) => c[1].b));
  modal({ title: T('İstatistik'), body: `<div class="kpi"><div><b>${fmtSize(s.total)}</b><span>${T('Toplam indirilen')}</span></div><div><b>${nf(s.count, 0)}</b><span>${T('Tamamlanan dosya')}</span></div><div><b>${fmtSize(days[13].v)}</b><span>${T('Bugün')}</span></div></div><h4>${T('Son 14 gün')}</h4><div class="bars">${days.map((x) => `<div title="${x.d.toLocaleDateString(LANG)}: ${fmtSize(x.v)}"><i class="${x.v ? '' : 'z'}" style="height:${(x.v / max) * 100}%"></i>${x.d.getDate()}</div>`).join('')}</div>${cats.length ? `<h4>${T('Kategoriye göre')}</h4>${cats.map(([id, c]) => `<div class="hb"><span>${esc(T((S.meta.categories.find((x) => x.id === id) || { name: 'Diğer' }).name))}</span><i style="width:${Math.max(1, (c.b / cm) * 100)}%"></i><span>${fmtSize(c.b)}</span></div>`).join('')}` : ''}` });
}

function removeDialog(ids) {
  const withFile = ids.some((i) => S.items.get(i)?.path), part = ids.some((i) => { const x = S.items.get(i); return x && x.status !== 'completed' && x.downloaded > 0; });
  const go = (f) => { call('remove', ids, f); S.sel.clear(); };
  if (!withFile && ids.every((i) => !S.items.get(i)?.downloaded)) return go(false);
  const d = modal({ title: ids.length === 1 ? S.items.get(ids[0]).name : T('# indirme silinsin mi?').replace('#', nf(ids.length, 0)), body: [withFile && `${T('Dosyayla birlikte sil')}: ${T('Dosyalar çöp kutusuna taşınır.')}`, part && T('Bitmemiş indirmenin inen kısmı da silinir.')].filter(Boolean).map((x) => `<p class="steps">${x}</p>`).join(''), foot: `<button class="btn" data-close>${T('İptal')}</button>${withFile ? `<button class="btn df">${T('Dosyayla birlikte sil')}</button>` : ''}<button class="btn red go">${T('Listeden kaldır')}</button>`, focus: '.go' });
  $('.go', d.el).onclick = () => { go(false); d.close(); }; const f = $('.df', d.el); if (f) f.onclick = () => { go(true); d.close(); };
}

function updateText() {
  const u = S.meta.update;
  return { off: T('Kapalı'), idle: '', checking: T('Denetleniyor') + '…', none: T('Güncel'), downloading: `${T('Yeni sürüm iniyor')}: ${u.version} (${fmtPct(u.percent || 0)})`, ready: `${T('Yeni sürüm hazır')}: ${u.version}`, manual: `${T('Yeni sürüm var, taşınabilir sürümü elle indir')}: ${u.version}`, error: errText({ code: u.code }) }[u.status];
}
let settingsTab = 'Genel';
/** Açık pencerede arkadan değişen bilgiyi (eklenti bağlantısı, güncelleme, biten tarama) yeniler. */
let live = null;
function settingsDialog(tab = settingsTab) {
  const s = () => S.meta.settings, num = (k, min, max, v = s()[k]) => `<input type="number" data-k="${k}" min="${min}" max="${max}" value="${v}">`;
  const langs = () => S.meta.subLangs.map((k) => [k, langName(k)]).sort((a, b) => a[1].localeCompare(b[1], LANG));
  const sel = (k, list) => `<select data-k="${k}">${opts(list, s()[k])}</select>`, txt = (k, ph = '') => `<input data-k="${k}" value="${esc(s()[k])}" placeholder="${esc(ph)}" spellcheck="false">`;
  const pages = {
    'Genel': () => `${field('Dil', sel('language', [['auto', T('Sistem dili')], ['tr', 'Türkçe'], ['en', 'English']]))}${field('İndirme klasörü', `<div class="inl"><input value="${esc(s().baseDir)}" readonly><button class="btn base">${T('Seç')}</button></div>`)}${sw('clipboardWatch', 'Panoyu izle', s().clipboardWatch, 'Kopyalanan bağlantıları yakalar')}${sw('notifications', 'Bildirimler', s().notifications)}${sw('sound', 'Bildirim sesi', s().sound)}${sw('startWithSystem', 'Bilgisayarla birlikte başlat', s().startWithSystem)}${sw('closeToTray', 'Kapatınca arka planda çalış', s().closeToTray)}${sw('miniWindow', 'Mini pencere', s().miniWindow, 'Hızı gösterir, bağlantı bırakılabilir')}<h4>${T('Güncelleme')}</h4><div class="proj" data-live><div><b>${T('Sürüm')} ${esc(S.meta.version)}</b><span class="sub upst">${esc(updateText())}</span></div>${S.meta.update.status === 'ready' ? `<button class="btn red upin">${T('Yeniden başlat ve kur')}</button>` : `<button class="btn upch" ${S.meta.update.status === 'off' ? 'disabled' : ''}>${T('Şimdi denetle')}</button>`}</div>${field('GitHub anahtarı (isteğe bağlı)', `<input type="password" data-upkey autocomplete="off" placeholder="${S.meta.updateKey ? T('Kayıtlı') : 'github_pat_…'}">`, 'Yalnızca depo gizliyse gerekir. Okuma izni olan bir anahtar yeter, bu bilgisayarda şifreli saklanır.')}`,
    'Telefon': () => `${sw('phoneOn', 'Telefondan bağlantı al', s().phoneOn, 'Yalnızca aynı ağdaki (Wi-Fi) cihazlar ulaşabilir')}${field('Bağlantı noktası', num('phonePort', 1024, 65535), S.meta.phone.error ? 'Bağlantı noktası kullanımda, başka bir numara dene.' : '')}${s().phoneOn && S.meta.phone.on ? `<div class="qr"></div>` : ''}`,
    'İndirme': () => `<div class="g3">${field('Aynı anda indirme', num('maxConcurrent', 1, 20))}${field('İndirme başına bağlantı', s().autoConnections ? `<input value="${T('Otomatik')}" disabled>` : num('connections', 1, 32))}${field('Hata olunca deneme', num('retries', 0, 100))}</div>${sw('autoConnections', 'Bağlantı sayısını otomatik bul', s().autoConnections, 'Her site için en hızlı sayıyı dener ve hatırlar')}${sw('earlyStart', 'Ekleme penceresi açıkken indirmeye başla', s().earlyStart, 'Onayını beklerken arkada iner, vazgeçersen silinir')}${sw('limitOn', 'Hız sınırı', s().limitOn)}${field('Hız sınırı (KB/sn)', num('limitKB', 1, 10485760))}${sw('speedSchedule.on', 'Saate göre hız sınırı', s().speedSchedule.on)}<div class="g3">${field('Başlangıç', `<input type="time" data-k="speedSchedule.from" value="${s().speedSchedule.from}">`)}${field('Bitiş', `<input type="time" data-k="speedSchedule.to" value="${s().speedSchedule.to}">`)}${field('Hız sınırı (KB/sn)', num('speedSchedule.limitKB', 1, 10485760, s().speedSchedule.limitKB))}</div>${sw('quota.on', 'Kota', s().quota.on, 'Belirli sürede en fazla bu kadar indirir, dolunca bekler')}<div class="g2">${field('Kota (MB)', num('quota.mb', 1, 100000000, s().quota.mb))}${field('Süre (saat)', num('quota.hours', 1, 720, s().quota.hours))}</div><div class="g2">${field('Aynı adlı dosya varsa', sel('conflict', [['rename', T('Yeni ad ver')], ['overwrite', T('Üzerine yaz')]]))}${field('Alt klasör', sel('subfolder', [['none', T('Yok')], ['host', T('Siteye göre')], ['date', T('Aya göre')]]))}</div>${sw('extractZip', 'ZIP dosyalarını otomatik aç', s().extractZip)}`,
    'Kategoriler': () => `<div class="cat sub"><span>${T('Ad')}</span><span>${T('Uzantılar (boşlukla ayır)')}</span><span>${T('Siteler (boşlukla ayır)')}</span></div>${S.meta.categories.map((c) => `<div class="cat" data-c="${esc(c.id)}"><input data-f="name" aria-label="${T('Ad')}" value="${esc(T(c.name))}"><input data-f="exts" aria-label="${T('Uzantılar (boşlukla ayır)')}" value="${esc(c.exts.join(' '))}"><input data-f="hosts" aria-label="${T('Siteler (boşlukla ayır)')}" value="${esc((c.hosts || []).join(' '))}"><button class="ib" data-dir aria-label="${T('Klasörü değiştir')}" title="${esc(c.path)}">${icon('folder', 15)}</button>${c.id === 'other' ? '<span></span>' : `<button class="ib" data-del aria-label="${T('Sil')}">${icon('x', 15)}</button>`}</div>`).join('')}<div><button class="btn addc">${icon('plus', 15)}${T('Kategori ekle')}</button></div>`,
    'Tarayıcı': () => `<h4 data-live>${T('Tarayıcı eklentisi')}: ${T(S.meta.bridge.connected ? 'Bağlı' : 'Bağlı değil')}</h4><ol class="steps"><li>${T('Aşağıdaki düğmeyle eklenti klasörünün yolunu kopyala.')}</li><li>${T('Chrome, Edge, Brave ya da Opera’da chrome://extensions sayfasına gir, Geliştirici modunu aç.')}</li><li>${T('“Paketlenmemiş öğe yükle” de, çıkan penceredeki Klasör kutusuna yapıştır, Klasör Seç’e bas. Klasör açılıp boş görünürse bir daha bas.')}</li></ol><div class="inl"><button class="btn ext">${T('Yolu kopyala')}</button><button class="btn extd">${T('Klasörü aç')}</button></div><small>${T('Edge açılışta uzantıları kapatmayı önerirse “Şimdi değil”i seç.')}</small><small>${T('Bir indirmeyi tarayıcıda bırakmak için bağlantıya Alt tuşuna basarak tıkla.')}</small>${sw('confirmAdd', 'Eklemeden önce sor', s().confirmAdd, 'Tarayıcıdan gelen indirmelerde pencere açılır')}<div class="g2">${field('Yakalanacak en küçük dosya (KB)', num('browserMinKB', 0, 10485760))}${field('Yerel bağlantı noktası', num('bridgePort', 1024, 65535), S.meta.bridge.error ? 'Bağlantı noktası kullanımda, başka bir numara dene.' : '')}</div>${field('Yakalanmayacak uzantılar', txt('browserSkip', 'jpg png'))}`,
    'Video': () => `${sw('subs', 'Altyazıyı da indir', s().subs, 'Videonun altyazısı varsa kendiliğinden birlikte iner')}<div class="g2">${field('Altyazı dili', sel('subLang', langs()))}${field('İkinci dil', sel('subLang2', [['', T('Yok')], ...langs()]))}</div>${field('Altyazının yeri', sel('subsMode', [['file', T('Videonun yanında ayrı dosya (.srt)')], ['embed', T('Videonun içinde')], ['both', T('İkisi de')]]), 'Yanındaki aynı adlı dosyayı oynatıcıların çoğu kendisi açar')}${sw('subsAuto', 'Otomatik oluşturulan altyazıyı da al', s().subsAuto, 'Hazır altyazı yoksa sitenin konuşmadan çıkardığı ya da çevirdiği iner')}${field('Video girişi için tarayıcı', sel('cookiesBrowser', [['', T('Yok')], ['firefox', 'Firefox'], ['chrome', 'Chrome'], ['edge', 'Edge'], ['brave', 'Brave'], ['opera', 'Opera'], ['vivaldi', 'Vivaldi']]), lu.platform === 'win32' ? 'Üyelik isteyen videolarda bu tarayıcıdaki oturumun kullanılır. Windows’ta Chrome ve Edge bunu engelliyor, onlarda videoyu eklentiyle gönder' : 'Üyelik isteyen videolarda bu tarayıcıdaki oturumun kullanılır')}<div class="f"><div><button class="btn upd">${T('Video araçlarını güncelle')}</button></div><small>${T('Siteler değiştikçe kendiliğinden de güncellenir')}</small></div>`,
    'Ağ': () => `${field('Proxy', sel('proxyMode', [['system', T('Sistem ayarı')], ['none', T('Kullanma')], ['manual', T('Elle gir')]]))}${s().proxyMode !== 'manual' ? '' : field('Proxy adresi', txt('proxy', 'http://127.0.0.1:8080  ·  socks5://127.0.0.1:1080'))}${field('Tarayıcı kimliği (User-Agent)', txt('userAgent', T('Varsayılan')))}<h4>${T('Site girişleri')}</h4><small>${T('Parolalar bu bilgisayarda şifreli saklanır.')}</small>${S.meta.logins.map((l) => `<div class="cat" data-l="${esc(l.id)}"><input data-f="host" aria-label="${T('Site')}" value="${esc(l.host)}"><input data-f="user" aria-label="${T('Kullanıcı adı')}" value="${esc(l.user)}"><input data-f="pass" type="password" aria-label="${T('Parola')}" placeholder="${l.hasPass ? '••••••' : T('Parola')}"><button class="ib" data-del aria-label="${T('Sil')}">${icon('x', 15)}</button></div>`).join('')}<div class="cat" data-l=""><input data-f="host" aria-label="${T('Site')}" placeholder="site.com"><input data-f="user" aria-label="${T('Kullanıcı adı')}" placeholder="${T('Kullanıcı adı')}"><input data-f="pass" type="password" aria-label="${T('Parola')}" placeholder="${T('Parola')}"><button class="ib addl" aria-label="${T('Giriş ekle')}">${icon('plus', 15)}</button></div>`,
  };
  const d = modal({ title: T('Ayarlar'), wide: true, body: '', onClose: () => { live = null; } }), b = $('.body', d.el); b.classList.add('set');
  let qrTimer, wallTimer;
  const wall = async () => { // Windows'un sorusu yanıtlanmadan ya da "İptal" denince telefon bağlanamaz; izin çıkınca yazı kendiliğinden gider
    clearTimeout(wallTimer); if (!$('.qr', b)?.isConnected) return; const l = await call('phoneWall'), q = $('.qr', b); if (!l || !q?.isConnected) return;
    clearTimeout(wallTimer); wallTimer = setTimeout(wall, 5000); if (String(q.shut || '') !== String(l)) { q.shut = l; q.paint?.(); }
  };
  const qr = async () => {
    clearTimeout(qrTimer); const q = $('.qr', b); if (!q) return; const l = await call('phoneInfo'); if (!l || !q.isConnected) return;
    clearTimeout(qrTimer); qrTimer = setTimeout(qr, 4000); const key = l.map((x) => x.url).join(' '); if (q.key === key) return; q.key = key; // başka ağa geçilince adres değişir
    let i = Math.max(0, l.findIndex((x) => x.ip === q.ip)); const show = () => { q.ip = l[i]?.ip; q.innerHTML = l.length ? `<img src="${l[i].qr}" alt="QR"><div><p class="steps">${T('Karekodu telefonunun kamerasıyla okut. Açılan sayfaya bağlantı yapıştırınca indirme bu bilgisayarda başlar. Sayfayı ana ekrana eklersen bir daha okutman gerekmez.')}</p>${l.length > 1 ? field('Adres', `<select class="ip">${opts(l.map((x, n) => [n, x.ip]), i)}</select>`) : `<b>${esc(l[0].ip)}</b>`}<div class="wall"></div><button class="btn qrn" title="${T('Eski karekodla bağlanan telefonların erişimi kesilir.')}">${T('Karekodu yenile')}</button></div>` : `<p class="steps">${T('Yerel ağ bulunamadı. Bilgisayar Wi-Fi ya da kabloyla ağa bağlı mı?')}</p>`; const p = $('.ip', q); if (p) p.onchange = () => { i = Number(p.value); show(); }; q.paint(); };
    q.paint = () => { const w = $('.wall', q); if (w) w.innerHTML = (q.shut || []).includes(q.ip) ? `<p class="note bad">${T('Windows güvenlik duvarı telefonun bağlanmasını engelliyor.')}</p><button class="btn red fw">${T('İzin ver')}</button>` : `<small>${T('Windows güvenlik duvarı sorarsa izin ver.')}</small>`; };
    show();
  };
  const draw = () => {
    const all = () => $$('button,input,select', b), at = all().indexOf(document.activeElement), old = $('section', b), top = old?.dataset.t === tab ? old.scrollTop : 0;
    b.innerHTML = `<nav>${Object.keys(pages).map((p) => `<button class="nav ${p === tab ? 'on' : ''}" data-p="${p}"><span>${T(p)}</span></button>`).join('')}</nav><section data-t="${tab}">${pages[tab]()}</section>`;
    $('section', b).scrollTop = top; if (at >= 0) all()[at]?.focus(); // odak aynı sırada kalır: eklenen satırda adına, silinende bir sonrakine geçer
    qr(); wall();
  };
  live = () => { // yazılmakta olan kutulara dokunmaz; tıklanan sekme (tab) henüz çizilmemiş olabilir, ekrandaki yenilenir
    const n = document.createElement('div'); n.innerHTML = pages[$('section', b).dataset.t](); const z = $$('[data-live]', n);
    $$('[data-live]', b).forEach((x, i) => { if (!z[i] || x.outerHTML === z[i].outerHTML) return; const f = x.contains(document.activeElement); x.replaceWith(z[i]); if (f) $('button', z[i])?.focus(); });
    for (const x of $$('.sw input', b)) { const y = $(`[data-k="${x.dataset.k}"]`, n); if (y) x.checked = y.checked; }
  };
  const fresh = async () => { S.meta = await lu.call('meta'); if (LANG !== S.meta.locale) { LANG = S.meta.locale; renderShell(); } else { renderRail(); renderStat(); draw2(); } draw(); };
  live.fresh = fresh;
  const words = (x) => x.split(/[\s,;]+/).filter(Boolean);
  const cats = () => $$('[data-c]', b).map((r) => { const o = S.meta.categories.find((c) => c.id === r.dataset.c), n = $('[data-f=name]', r).value; return { ...o, name: n === T(o.name) ? o.name : n, dir: o.dir === o.name && n.trim() ? n.trim() : o.dir, exts: words($('[data-f=exts]', r).value), hosts: words($('[data-f=hosts]', r).value) }; });
  const logins = () => $$('[data-l]', b).map((r) => ({ id: r.dataset.l || undefined, host: $('[data-f=host]', r).value, user: $('[data-f=user]', r).value, pass: $('[data-f=pass]', r).value })).filter((l) => l.host && l.user);
  b.addEventListener('change', async (e) => {
    const t = e.target, k = t.dataset.k;
    if (k) { const v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Number(t.value) : t.value; const [a, c] = k.split('.'); await call('setSettings', c ? { [a]: { ...s()[a], [c]: v } } : { [a]: v }); if (['proxyMode', 'phoneOn', 'phonePort', 'bridgePort', 'autoConnections'].includes(k)) await fresh(); else if (k === 'language') { d.close(); await fresh(); settingsDialog(tab); } else S.meta = await lu.call('meta');
      if (['number', 'time'].includes(t.type) && t.isConnected) t.value = c ? s()[a][c] : s()[a]; } // sınırların dışında kalan değer düzeltilmiş olabilir
    else if ('upkey' in t.dataset) { await call('setUpdateKey', t.value); await fresh(); }
    else if (t.closest('[data-c]')) { await call('setCategories', cats()); S.meta = await lu.call('meta'); if (t.dataset.f === 'name' && !t.value.trim()) t.value = T(S.meta.categories.find((x) => x.id === t.closest('[data-c]').dataset.c)?.name || ''); } // arada silinmiş olabilir
    else if (t.closest('[data-l]')) { const r = t.closest('[data-l]'); if (r.dataset.l) await call('setLogins', logins()); else if ($$('input', r).every((x) => x.value.trim())) { await call('setLogins', logins()); await fresh(); } } // yeni satır dolunca kaydet, unutulmasın
  });
  b.addEventListener('click', async (e) => {
    const q = (x) => e.target.closest(x);
    if (q('[data-p]')) { tab = settingsTab = q('[data-p]').dataset.p; await fresh(); }
    else if (q('.base')) { const p = await call('pickDir'); if (p) { await call('setSettings', { baseDir: p }); fresh(); } }
    else if (q('.addc')) { await call('setCategories', [...cats(), { name: T('Yeni kategori'), dir: T('Yeni kategori'), exts: [], hosts: [] }]); fresh(); }
    else if (q('[data-dir]')) { const id = q('[data-c]').dataset.c, p = await call('pickDir', q('[data-dir]').title); if (p) { await call('setCategories', cats().map((x) => (x.id === id ? { ...x, dir: p } : x))); fresh(); } }
    else if (q('[data-del]')) { const c = q('[data-c]'), l = q('[data-l]'); if (c) {
      const list = cats(), i = list.findIndex((x) => x.id === c.dataset.c), [old] = list.splice(i, 1); await call('setCategories', list);
      toast(T('“#” silindi').replace('#', () => T(old.name)), { tag: 'geri', ms: 10000, action: T('Geri al'), run: async () => { const now = (await lu.call('meta')).categories; await call('setCategories', [...now.slice(0, i), old, ...now.slice(i)]); (live?.fresh || fresh)(); } });
    } else await call('setLogins', logins().filter((x) => x.id !== l.dataset.l)); fresh(); }
    else if (q('.addl')) { const r = $$('[data-l=""] input', b), no = r.slice(0, 2).find((x) => !x.value.trim()); if (no) return no.focus(); await call('setLogins', logins()); await fresh(); $('[data-l=""] input', b).focus(); }
    else if (q('.qrn')) { await call('phoneReset'); await qr(); $('.qrn', b)?.focus(); }
    else if (q('.fw')) { q('.fw').disabled = true; await call('phoneAllow'); await wall(); const f = $('.fw', b); if (f) f.disabled = false; }
    else if (q('.upch')) call('checkUpdate'); else if (q('.upin')) call('installUpdate');
    else if (q('.ext')) { if (await call('extension')) toast(T('Klasörün yolu kopyalandı')); }
    else if (q('.extd')) call('extension', true);
    else if (q('.upd')) { q('.upd').disabled = true; try { await lu.call('updateTools'); toast(T('Güncellendi')); } catch (x) { toast(errText(x), { bad: true }); } draw(); }
  });
  draw();
}

function palette() {
  const cmds = [
    ['plus', 'Yeni indirme', () => addDialog()], ['clip', 'Panodan indir', fromClip], ['globe', 'Site tarayıcı', grabDialog], ['play', 'Tümünü sürdür', () => call('resumeAll')], ['pause', 'Tümünü duraklat', () => call('pauseAll')], ['gauge', 'Hız sınırı', ACT.limit], ['folder', 'İndirme klasörünü aç', () => call('openBase')], ['check', 'Tamamlananları temizle', () => call('clearCompleted')], ['list', 'Listeyi içe aktar', importList], ['list', 'Listeyi dışa aktar', () => call('exportList')], ['globe', 'Telefondan gönder', () => settingsDialog('Telefon')], ['chart', 'İstatistik', statsDialog], ['gear', 'Ayarlar', () => settingsDialog()], ['wait', 'Yeni kuyruk', () => queueDialog()],
  ].map(([i, t, run]) => ({ i, t: T(t), run }));
  const d = modal({ title: T('Komut ara'), cls: 'pal', body: `<input placeholder="${T('Komut ara')}" aria-label="${T('Komut ara')}"><div class="l"></div>` }), inp = $('input', d.el), l = $('.l', d.el); let hit = [], n = 0;
  const draw = () => { const w = fold(inp.value.trim()); hit = [...cmds, ...(w.length > 1 ? [...S.items.values()].slice(0, 5000).map((x) => ({ i: x.category in P ? x.category : 'other', t: x.name, run: () => { S.q = $('#q').value = ''; setView('all'); select(x.id); $('.list').focus(); } })) : [])].filter((c) => fold(c.t).includes(w)).slice(0, cmds.length); n = Math.min(n, Math.max(0, hit.length - 1)); l.innerHTML = hit.map((c, i) => `<button tabindex="-1" class="nav ${i === n ? 'on' : ''}" data-i="${i}">${icon(c.i)}<span>${esc(c.t)}</span></button>`).join('') || `<div class="sub">${T('Sonuç yok')}</div>`; $('.on', l)?.scrollIntoView({ block: 'nearest' }); };
  const run = (i) => { const c = hit[i]; if (c) { d.close(); c.run(); } };
  inp.oninput = () => { n = 0; draw(); }; inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); run(n); } const s = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (s && hit.length) { e.preventDefault(); n = (n + s + hit.length) % hit.length; draw(); } };
  l.onclick = (e) => { const b = e.target.closest('button'); if (b) run(b.dataset.i); }; draw();
}
