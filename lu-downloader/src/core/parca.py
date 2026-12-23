# yt-dlp eklentisi (bkz. media.js, repair)
# 1. Dosyaya eklenen her parçadan sonra yanına "sıra boy" satırı yazar. yt-dlp birkaç parçayı aynı anda indirirken kendi
#    kaydına (.ytdl) henüz eklenmemiş bir parçanın sırasını yazabiliyor; o kayıtla sürdürülen videoda parça eksik ya da çift kalıyor.
# 2. Bağlantısı değişen videoda, ayrılan son bölüm (.eski) yeni bağlantıdan gelenle aynı değilse hiçbir şey yazmadan durur.
# 3. LU_ALTYAZI verilmişse istenen dillerin altyazısını video inerken arka planda indirir; dosyaları uygulama işler (subs.js).
#    Altyazı videoyu ne bekletir ne düşürür: bulunamayan, inmeyen ya da takılan altyazı atlanır.
# 4. Sitenin altyazı listesi okunamazsa video yine açılır.
# 5. Canlı yayın, nerede kesilirse kesilsin açılabilen bir biçimde yazılır (MP4 yarıda kesilince açılmaz); uygulama bitince çevirir.
#    Yanıt vermeyen bağlantı sonsuza dek beklenmez, FFmpeg'in neden durduğu da uygulamaya ulaşır.
# 6. Uygulama çökerse yt-dlp de FFmpeg'iyle birlikte kapanır. Canlı yayında ekrana bir şey yazmadığından uygulamanın gittiğini
#    kendisi fark etmez, arkada tek başına sonsuza dek kaydederdi.
# 7. Hız sınırı videonun toplamına uygulanır; yt-dlp onu aynı anda inen her parçaya ayrı ayrı uyguluyor. Sınırı uygulama LU_HIZ
#    dosyasına yazar ve indirme sürerken de değiştirir. Altyazı sınırlanmaz.
# 8. Sitenin sertifikası Windows'un listesine göre de denetlenir. HTTPS'i tarayan antivirüsler ve şirket ağları sertifikasını yalnızca
#    oraya koyar; yt-dlp kendi içindeki listeye bakıp bağlanmayı reddediyordu.
# 9. Site "çok istek geldi" deyince (429, 503) bütün parçalar birlikte bekler, sonra daha azı aynı anda istenir. yt-dlp hiç beklemeden
#    on kez daha isteyip videoyu düşürüyordu.
import json
import os
import re
import signal
import ssl
import subprocess
import sys
import threading
import time


def stop():
    sys.stderr.write('ERROR: LUDIFFERS\n')
    sys.stderr.flush()
    os._exit(1)


def watch(app):
    if os.name == 'nt':
        import ctypes
        kernel = ctypes.WinDLL('kernel32')
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        handle = kernel.OpenProcess(0x00100000, False, app)
        if not handle or kernel.WaitForSingleObject(handle, 0xFFFFFFFF) != 0:
            return
        subprocess.Popen(['taskkill', '/pid', str(os.getpid()), '/t', '/f'], creationflags=0x08000000)
    else:
        while True:
            time.sleep(1)
            try:
                os.kill(app, 0)
            except ProcessLookupError:
                os.killpg(0, signal.SIGTERM)
                return


if os.environ.get('LU_PID', '').isdigit():
    threading.Thread(target=watch, args=(int(os.environ['LU_PID']),), daemon=True).start()

try:
    from yt_dlp.networking import _helper

    _certs = _helper.ssl_load_certs

    def ssl_load_certs(context, use_certifi=True):
        _certs(context, use_certifi)
        if use_certifi:
            try:
                _certs(context, False)
            except Exception:
                pass

    _helper.ssl_load_certs = ssl_load_certs
except Exception:
    pass

try:
    # Tarayıcı taklidi yapan istekler (curl) listeyi dosyadan okur ve Windows'ta Türkçe harfli yolu açamaz (C:\Users\Çağrı):
    # dosya geçerli klasöre yazılıp yalnız adıyla verilir (bkz. media.js, launch).
    from curl_cffi import curl

    _roots = os.path.join(os.path.dirname(os.environ['LU_HIZ']), 'kok.pem')
    _once = threading.Lock()
    _plain = curl.Curl._ensure_cacert

    def _ensure_cacert(self):
        try:
            with _once:
                if not os.path.exists(_roots):
                    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
                    _certs(context, False)
                    with open(curl.DEFAULT_CACERT, 'rb') as f:
                        text = f.read()
                    with open(_roots, 'wb') as f:
                        f.write(text + b'\n' + ''.join(map(ssl.DER_cert_to_PEM_cert, context.get_ca_certs(True))).encode())
            if not self._is_cert_set:
                self.setopt(curl.CurlOpt.CAINFO, 'kok.pem')
                self.setopt(curl.CurlOpt.PROXY_CAINFO, 'kok.pem')
        except Exception:
            _plain(self)

    if os.path.samefile(os.path.dirname(_roots), os.getcwd()):
        curl.Curl._ensure_cacert = _ensure_cacert
except Exception:
    pass

try:
    from yt_dlp.downloader.common import FileDownloader

    _file = os.environ['LU_HIZ']
    _lock = threading.Lock()
    _mine = threading.local()
    _pace = {'seen': 0, 'rate': 0, 'base': 0, 'at': time.monotonic(), 'tail': 0}

    def _allowed():
        return _pace['base'] + (time.monotonic() - _pace['at']) * _pace['rate']

    # util.js'teki Limiter'ın aynısı: sınır değişince bekleyenler sırasını korur.
    def _rate():
        now = time.monotonic()
        if now - _pace['seen'] > 0.3:
            _pace['seen'] = now
            try:
                with open(_file) as f:
                    text = f.read()
                if text.endswith('\n') and int(text) != _pace['rate']:
                    base = _allowed()
                    _pace.update(base=base, at=now, rate=int(text), tail=_pace['tail'] if int(text) else base)
            except Exception:
                pass
        return _pace['rate']

    def slow_down(self, start_time, now, byte_counter):
        if self.params.get('lu_free'):
            return
        old = getattr(_mine, 'at', (None, 0))
        more = byte_counter - old[1] if old[0] == start_time else byte_counter
        _mine.at = (start_time, byte_counter)
        with _lock:
            rate = _rate()
            if not rate or more <= 0:
                return
            end = _pace['tail'] = max(_pace['tail'], _allowed() - rate / 10) + more
        while True:
            with _lock:
                rate = _rate()
                left = (end - _allowed()) / rate if rate else 0
            if left <= 0.004:
                return
            time.sleep(min(left, 0.25))

    FileDownloader.slow_down = slow_down
except Exception:
    pass


try:
    from yt_dlp.downloader.fragment import FragmentFD

    _append = FragmentFD._append_fragment

    def _append_fragment(self, ctx, content, *args, **kwargs):
        name = str(ctx.get('fragment_filename_sanitized'))
        kept = ctx['tmpfilename'] + '.eski'
        if os.path.exists(kept):
            with open(kept, 'rb') as f:
                if f.read() != content:
                    stop()
            os.remove(kept)
        result = _append(self, ctx, content, *args, **kwargs)
        try:
            with open(ctx['tmpfilename'] + '.lu', 'a') as log:
                log.write(f"{int(name.rpartition('-Frag')[2])} {ctx['dest_stream'].tell()}\n")
        except Exception:
            pass
        return result

    FragmentFD._append_fragment = _append_fragment
except Exception:
    pass

try:
    from yt_dlp.networking.exceptions import HTTPError

    _fetch = FragmentFD._download_fragment
    _report = FileDownloader.report_retry
    _turn = threading.Condition()
    _sent = threading.local()
    _calm = {'now': 0, 'most': 99, 'top': 99, 'until': 0, 'step': 0, 'fine': 0}

    def _download_fragment(self, *args, **kwargs):
        with _turn:
            while _calm['now'] >= _calm['most'] or time.monotonic() < _calm['until']:
                _turn.wait(max(0.02, min(0.25, _calm['until'] - time.monotonic())))
            _calm['now'] += 1
            _sent.asked = time.monotonic()
        try:
            result = _fetch(self, *args, **kwargs)
        finally:
            with _turn:
                _calm['now'] -= 1
                _turn.notify_all()
        with _turn:
            _calm['fine'] += 1
            if _calm['fine'] % 40 == 0:  # yavaş yavaş yeniden hızlanır
                _calm.update(most=min(_calm['top'], _calm['most'] + 1), step=0)
        return result

    def report_retry(self, err, count, retries, *args, **kwargs):
        _report(self, err, count, retries, *args, **kwargs)
        if count > retries or not isinstance(err, HTTPError) or err.status not in (429, 503) or self.params.get('lu_free'):
            return
        now = time.monotonic()
        with _turn:
            if getattr(_sent, 'asked', now) >= _calm['until']:  # aynı anda reddedilenler bir kez sayılır
                if _calm['fine'] or not _calm['step']:  # hiçbiri inmiyorsa sorun sayıda değildir, yalnız beklenir
                    busy = max(2, min(_calm['most'], _calm['now'] + 1))
                    _calm.update(most=busy // 2 if busy > 6 else busy - 1, top=busy - 1)
                after = str(err.response.headers.get('Retry-After') or '')
                wait = min(60, int(after)) if after.isdigit() else min(30, 2 ** _calm['step'])
                _calm.update(until=now + max(1, wait), step=_calm['step'] + 1, fine=0)
            until = _calm['until']
        time.sleep(max(0, until - now))
        _sent.asked = time.monotonic()

    FragmentFD._download_fragment = _download_fragment
    FileDownloader.report_retry = report_retry
except Exception:
    pass

try:
    from yt_dlp.downloader.http import HttpFD
    from yt_dlp.networking import Request
    from yt_dlp.networking.exceptions import HTTPError

    _download = HttpFD.real_download

    def real_download(self, filename, info_dict):
        part = self.temp_name(filename)
        kept = part + '.eski'
        if os.path.exists(kept):
            with open(kept, 'rb') as f:
                tail = f.read()
            end = os.path.getsize(part)
            headers = {**(info_dict.get('http_headers') or {}), 'Accept-Encoding': 'identity', 'Range': f'bytes={end - len(tail)}-{end - 1}'}
            try:
                res = self.ydl.urlopen(Request(info_dict['url'], headers=headers))
                same = res.status != 206 or res.read(len(tail)) == tail  # aralık vermeyen sunucuda yt-dlp zaten baştan indirir
                res.close()
            except HTTPError as e:
                if e.status != 416:
                    raise
                same = False
            if not same:
                stop()
            os.remove(kept)
        return _download(self, filename, info_dict)

    HttpFD.real_download = real_download
except Exception:
    pass

try:
    from yt_dlp.downloader.external import FFmpegFD

    _ffmpeg = FFmpegFD._call_downloader

    def _call_downloader(self, tmpfilename, info_dict):
        if info_dict.get('is_live'):
            more = {**(info_dict.get('downloader_options') or {})}
            more['ffmpeg_args'] = ['-rw_timeout', '30000000', *(more.get('ffmpeg_args') or [])]
            out = ['-loglevel', 'warning']
            if not str(info_dict.get('protocol')).startswith('rtmp'):
                codec = str(info_dict.get('vcodec') or 'avc').lower()
                out += ['-f', 'mpegts' if re.match('avc|h26|hvc|hev|dvh|none', codec) else 'matroska']
            more['ffmpeg_args_out'] = [*(more.get('ffmpeg_args_out') or []), *out]
            info_dict = {**info_dict, 'downloader_options': more}
        return _ffmpeg(self, tmpfilename, info_dict)

    FFmpegFD._call_downloader = _call_downloader
except Exception:
    pass

try:
    from yt_dlp.extractor.common import InfoExtractor

    def forgiving(real):
        def extract(self, *args, **kwargs):
            try:
                return real(self, *args, **kwargs)
            except Exception as e:
                self.report_warning(f'LUSUBS: {e}')
                return {}
        return extract

    InfoExtractor.extract_subtitles = forgiving(InfoExtractor.extract_subtitles)
    InfoExtractor.extract_automatic_captions = forgiving(InfoExtractor.extract_automatic_captions)
except Exception:
    pass

WANT = json.loads(os.environ.get('LU_ALTYAZI') or 'null')  # {langs: [[kod, öbür yazılışları...]], known: bilinen dil adları, auto: konuşmadan çıkarılan da olur mu}
if WANT:
    try:
        import concurrent.futures.thread as pools
        import threading
        import time

        from yt_dlp import YoutubeDL
        from yt_dlp.downloader import get_suitable_downloader
        from yt_dlp.networking import Request
        from yt_dlp.utils import DownloadError, dfxp2srt

        SKIP = ('json', 'json3', 'srv1', 'srv2', 'srv3', 'mhtml')

        def norm(key):
            return str(key or '').lower().replace('_', '-')

        def words(key):
            return {w for w in re.split(r'[\W\d_]+', norm(key)) if w}

        def texts(formats):
            """Aynı altyazının okunabilen biçimlerinden en uygunu. Yayın listesinde aynı dilden iki tane olabilir: biri yalnızca yabancı konuşmaların çevirisidir."""
            usable = [f for f in formats or [] if (f.get('url') or f.get('data')) and f.get('ext') not in SKIP]
            live = [f for f in usable if str(f.get('protocol')).startswith('m3u8')]
            if live:
                return list({f['url']: f for f in live}.values())[:2]
            return [max(usable, key=lambda f: ('ttml', 'ass', 'vtt', 'srt').index(f['ext']) if f.get('ext') in ('ttml', 'ass', 'vtt', 'srt') else -1)] if usable else []

        def best(subs, names, human=()):
            """Dile en uygun altyazı ve sırası. human: insan yapımı altyazıların dilleri; onlardan çevrilen, konuşmadan çıkarılıp çevrilenden iyidir."""
            found = 9, []
            for key, formats in (subs or {}).items():
                k = norm(key)
                base, _, rest = k.partition('-')
                rank = (0 if k == names[0] + '-orig' else 1 if base == names[0] and rest in human else 2 if k == names[0]
                        else 3 if base == names[0] else 4 if words(k) & set(names) else 9)
                if rank < found[0] and texts(formats):
                    found = rank, texts(formats)
            return found

        def choose(manual, auto):
            human, out = {norm(k) for k in manual or {}}, {}
            for i, names in enumerate(WANT['langs']):
                _, subs = best(manual, names)
                kind = 'm'
                if not subs and WANT.get('auto'):
                    rank, subs = best(auto, names, human)
                    kind = 'a'
                    if rank and out:
                        subs = []  # ikinci dilin çevirisi, ilki varken gereksiz; konuşulan dilin kendisi (-orig) alınır
                out.update({f'{i}-{kind}-{n}': f for n, f in enumerate(subs)})
            if sum(1 for k in out if k.endswith('-m-0')) < len(WANT['langs']):  # dili anlaşılmayanlar: içeriğine bakılır
                known = set(WANT.get('known') or ())
                free = [v for k, v in (manual or {}).items() if k != 'live_chat' and not words(k) & known and not re.match(r'[a-z]{2,3}(-|$)', norm(k).replace('und', ''))]
                each = [f for v in free for f in ([x for y in v for x in texts([y])] if str(v[0].get('protocol')).startswith('m3u8') else texts(v))]
                out.update({f'x-m-{n}': f for n, f in enumerate(each[:4])})
            return out

        class Side:
            """Altyazı indiricisinin gördüğü ydl: ekrana yazmaz, hatada yalnızca o altyazıyı bırakır."""

            def __init__(self, ydl):
                self.ydl, self.gone, self.beat, self.seen = ydl, False, time.monotonic(), set()
                self.params = {**ydl.params, 'noprogress': True, 'quiet': True, 'lu_free': True, 'ratelimit': None, 'throttledratelimit': None, 'retries': 3, 'fragment_retries': 3, 'extractor_retries': 1,
                               'concurrent_fragment_downloads': 6, 'skip_unavailable_fragments': True, 'continuedl': False, '_no_ytdl_file': True, 'external_downloader': None}

            def __getattr__(self, name):
                return getattr(self.ydl, name)

            def urlopen(self, req):
                if self.gone:
                    raise DownloadError('bitti')
                req = Request(req) if isinstance(req, str) else req
                req.extensions.setdefault('timeout', 15)
                res = self.ydl.urlopen(req)
                if req.url not in self.seen:  # yinelenen istek ilerleme sayılmaz
                    self.seen.add(req.url)
                    self.beat = time.monotonic()
                return res

            def report_error(self, message=None, *args, is_error=True, **kwargs):
                if is_error:
                    raise DownloadError(str(message))

            trouble = report_error

            def to_screen(self, *args, **kwargs):
                pass

            to_stderr = report_warning = write_debug = report_file_already_downloaded = to_screen

        def fetch(side, info, sub, path):
            def get(sub):
                sub.setdefault('http_headers', info.get('http_headers'))
                if sub['http_headers'] is None:
                    sub['http_headers'] = side._calc_headers(sub)
                part = path + '.tmp'
                get_suitable_downloader(sub, side.params)(side, side.params).download(part, sub, True)
                with open(part, 'rb') as f:
                    return f.read()
            try:
                raw = sub['data'].encode() if sub.get('data') else get({**sub})
                if raw.lstrip()[:7] == b'#EXTM3U':
                    raw = get({**sub, 'ext': 'vtt', 'protocol': 'm3u8_native'})
                if b'<tt' in raw[:4000]:
                    raw = dfxp2srt(raw).encode()
                with open(path + '.tmp', 'wb') as f:
                    f.write(raw)
                os.replace(path + '.tmp', path)
            except Exception:
                pass

        def process_subtitles(self, video_id, manual, auto):
            return choose(manual, auto) or None

        def _write_subtitles(self, info, filename):
            subs = info.get('requested_subtitles') or {}
            if info.get('is_live'):
                subs = {}
            sys.stdout.write(f"LUSUBS|{','.join(subs)}\n")
            sys.stdout.flush()
            side, folder = Side(self), os.path.dirname(filename)
            jobs = []
            for name, sub in subs.items():
                path = os.path.join(folder, 'ham-' + name)
                if not os.path.exists(path):
                    jobs.append(threading.Thread(target=fetch, args=(side, info, sub, path), daemon=True))
                    jobs[-1].start()
            self._lu_subs = side, jobs
            return []

        _post, _close = YoutubeDL.post_process, YoutubeDL.close

        def post_process(self, filename, info, files_to_move=None):
            result = _post(self, filename, info, files_to_move)
            side, jobs = getattr(self, '_lu_subs', (None, []))
            start = time.monotonic()
            while any(j.is_alive() for j in jobs) and time.monotonic() < min(start + 120, max(side.beat, start) + 10):  # video bitti: ilerlemeyen altyazı 10 saniyeden çok beklenmez
                time.sleep(0.05)
            return result

        def close(self):
            side, _ = getattr(self, '_lu_subs', (None, []))
            if side:
                side.gone = True
                pools._threads_queues.clear()  # program kapanırken takılan altyazı isteğini beklemesin
            return _close(self)

        YoutubeDL.process_subtitles = process_subtitles
        YoutubeDL._write_subtitles = _write_subtitles
        YoutubeDL.post_process = post_process
        YoutubeDL.close = close
    except Exception:
        pass
