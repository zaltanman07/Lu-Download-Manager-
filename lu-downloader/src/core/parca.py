# yt-dlp eklentisi (bkz. media.js, repair)
# 1. Dosyaya eklenen her parçadan sonra yanına "sıra boy" satırı yazar. yt-dlp birkaç parçayı aynı anda indirirken kendi
#    kaydına (.ytdl) henüz eklenmemiş bir parçanın sırasını yazabiliyor; o kayıtla sürdürülen videoda parça eksik ya da çift kalıyor.
# 2. Bağlantısı değişen videoda, ayrılan son bölüm (.eski) yeni bağlantıdan gelenle aynı değilse hiçbir şey yazmadan durur.
import os
import sys


def stop():
    sys.stderr.write('ERROR: LUDIFFERS\n')
    sys.stderr.flush()
    os._exit(1)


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
