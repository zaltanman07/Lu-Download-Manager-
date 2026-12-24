'use strict';
// Sistemin proxy ayarı gerçek uygulamada: sabit proxy, dışında bırakılan adres, PAC betiği, yanıt vermeyen proxy'nin yedeği, uygulama açıkken değişen ayar.
// Windows'ta hesabın İnternet seçeneklerini değiştirip geri alır, bu yüzden orada yalnızca GitHub'ın makinesinde çalışır. Linux'ta ayar komut satırından verilir.
const { _electron } = require('playwright'), assert = require('assert'), fs = require('fs'), http = require('http'), net = require('net'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const WIN = process.platform === 'win32', KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (WIN && !process.env.CI) { console.log('ATLANDI: proxy denemesi Windows\'ta yalnızca GitHub makinesinde'); process.exit(0); }
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const reg = (...a) => execFileSync('reg', a, { stdio: 'ignore' }), set = (k, type, v) => reg('add', KEY, '/v', k, '/t', type, '/d', String(v), '/f'), unset = (k) => { try { reg('delete', KEY, '/v', k, '/f'); } catch {} };
let sorun = 0, gecti = 0; const t = async (ad, f) => { try { await f(); gecti++; console.log('✓', ad); } catch (e) { sorun++; console.log('✗', ad, '\n   ', String(e.stack || e).split('\n').slice(0, 6).join('\n    ')); } };

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lu-proxy-')); let gecen = [];
  // Gerçek proxy gibi: deneme adreslerini kendisi yanıtlar, kalanını iletir (Windows'ta ayar bütün hesabı etkiler)
  const proxy = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); gecen.push(u.hostname); if (u.hostname.endsWith('.test')) return r.end('proxyden ' + u.hostname); const p = http.request(q.url, { method: q.method, headers: q.headers }, (s) => { r.writeHead(s.statusCode, s.headers); s.pipe(r); }); p.on('error', () => r.destroy()); q.pipe(p); });
  proxy.on('connect', (q, k, head) => { const [h, port] = q.url.split(':'), u = net.connect(port, h, () => { k.write('HTTP/1.1 200 OK\r\n\r\n'); u.write(head); u.pipe(k); k.pipe(u); }); for (const x of [u, k]) x.on('error', () => { u.destroy(); k.destroy(); }); });
  const site = http.createServer((q, r) => { if (q.url === '/ayar.pac') { r.setHeader('Content-Type', 'application/x-ns-proxy-autoconfig'); return r.end(pac); } r.end('doğrudan'); }), bos = net.createServer();
  const P = await listen(proxy), S = await listen(site), D = await listen(bos); await new Promise((r) => bos.close(r)); // D: kimsenin dinlemediği kapı
  const pac = `function FindProxyForURL(u, h) { if (h === 'betik.test') return 'PROXY 127.0.0.1:${P}'; if (h === 'yedek.test') return 'PROXY 127.0.0.1:${D}; PROXY 127.0.0.1:${P}'; return 'DIRECT'; }`, DISI = 'disarida.test;*.github.com;*.githubusercontent.com;*.windows.net;*.microsoft.com';
  const open = async (args = []) => {
    const env = { ...process.env, LU_DATA: path.join(root, 'v'), LU_DOWNLOADS: root }, app = await _electron.launch(process.env.LU_EXE ? { executablePath: process.env.LU_EXE, args, env } : { executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox', ...args], env }), w = await app.firstWindow(); await w.waitForSelector('.rail');
    const al = async (url) => { const id = await w.evaluate((u) => lu.call('add', { url: u, queue: 'main' }), url); for (let i = 0; ; i++) { const it = await w.evaluate((x) => { const y = S.items.get(x); return y && { status: y.status, code: y.error && y.error.code, path: y.path, retry: y.autoRetry }; }, id); if (it && it.status === 'completed') return fs.readFileSync(it.path, 'utf8'); if (it && (it.status === 'error' || it.code)) return 'hata ' + it.code; if (i > 150) throw new Error('bitmedi ' + url + JSON.stringify(it)); await sleep(100); } };
    const ugra = async (url) => { gecen = []; const id = await w.evaluate((u) => lu.call('add', { url: u, queue: 'main' }), url); await sleep(2500); await w.evaluate((x) => lu.call('remove', [x]), id); return gecen; }; // adres yok: indirmenin bitmesi beklenmez, proxy'ye uğradı mı diye bakılır
    return { al, ugra, kapat: async () => { await app.evaluate(({ app: a }) => a.quit()).catch(() => {}); await sleep(1500); } };
  };
  const sabit = { proxy: `127.0.0.1:${P}`, disi: DISI }, betik = `http://127.0.0.1:${S}/ayar.pac`; let u;
  const ayar = async (x) => { // x: sabit, betik ya da hiçbiri
    if (!WIN) { if (u) await u.kapat(); u = await open(!x ? ['--no-proxy-server'] : x.proxy ? ['--proxy-server=' + x.proxy, '--proxy-bypass-list=' + x.disi] : ['--proxy-pac-url=' + x]); return; }
    set('ProxyEnable', 'REG_DWORD', x && x.proxy ? 1 : 0); if (x && x.proxy) { set('ProxyServer', 'REG_SZ', x.proxy); set('ProxyOverride', 'REG_SZ', x.disi + ';<local>'); } if (typeof x === 'string') set('AutoConfigURL', 'REG_SZ', x); else unset('AutoConfigURL');
    if (u) await sleep(12000); else u = await open(); // Chromium ayarı kayıttan izler
  };
  try {
    await ayar(sabit);
    await t('sabit proxy: indirme oradan geçiyor', async () => { assert.equal(await u.al('http://sabit.test/a.txt'), 'proxyden sabit.test'); });
    await t('dışında bırakılan adres ve bu bilgisayar proxy\'ye gitmiyor', async () => { assert.equal((await u.ugra('http://disarida.test/b.txt')).includes('disarida.test'), false); gecen = []; assert.equal(await u.al(`http://127.0.0.1:${S}/c.txt`), 'doğrudan'); assert.equal(gecen.includes('127.0.0.1'), false); assert.equal((await u.ugra('http://denetim.test/b.txt')).includes('denetim.test'), true); });
    await ayar(betik);
    await t(`PAC betiği${WIN ? ' (uygulama açıkken ayarlandı)' : ''}: adrese göre proxy ya da doğrudan`, async () => { assert.equal(await u.al('http://betik.test/d.txt'), 'proxyden betik.test'); assert.equal(await u.al(`http://127.0.0.1:${S}/e.txt`), 'doğrudan'); });
    await t('PAC betiğindeki ilk proxy yanıt vermiyorsa yedeği kullanılıyor', async () => { assert.equal(await u.al('http://yedek.test/f.txt'), 'proxyden yedek.test'); });
    await ayar(null);
    await t('proxy kapatılınca kullanılmıyor', async () => { assert.equal((await u.ugra('http://kapali.test/g.txt')).includes('kapali.test'), false); });
  } finally { if (WIN) { set('ProxyEnable', 'REG_DWORD', 0); for (const k of ['ProxyServer', 'ProxyOverride', 'AutoConfigURL']) unset(k); } if (u) await u.kapat(); }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); console.log(`proxy: ${gecti} deneme geçti, ${sorun} sorun`); process.exit(sorun ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
