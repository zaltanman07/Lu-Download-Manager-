# yt-dlp eklentisi: dosyaya eklenen her parçadan sonra yanına "sıra boy" satırı yazar (bkz. media.js, repair).
# yt-dlp birkaç parçayı aynı anda indirirken kendi kaydına (.ytdl) henüz eklenmemiş bir parçanın sırasını yazabiliyor;
# o kayıtla sürdürülen videoda parça eksik ya da çift kalıyor.
try:
    from yt_dlp.downloader.fragment import FragmentFD

    _append = FragmentFD._append_fragment

    def _append_fragment(self, ctx, *args, **kwargs):
        name = str(ctx.get('fragment_filename_sanitized'))
        result = _append(self, ctx, *args, **kwargs)
        try:
            with open(ctx['tmpfilename'] + '.lu', 'a') as log:
                log.write(f"{int(name.rpartition('-Frag')[2])} {ctx['dest_stream'].tell()}\n")
        except Exception:
            pass
        return result

    FragmentFD._append_fragment = _append_fragment
except Exception:
    pass
