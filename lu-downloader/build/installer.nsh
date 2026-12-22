; .torrent dosyaları ve magnet bağlantıları (electron-builder "protocols" ayarını Windows'ta kullanmaz).
; Başka bir torrent programı kayıtlıysa ona dokunulmaz; Lu Downloader "Birlikte aç" listesinde ve
; Windows'un Varsayılan uygulamalar ekranında yine seçilebilir.
!define LU_OPEN '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
!define LU_ICON "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
!define LU_RUN "Software\Microsoft\Windows\CurrentVersion"

!macro customInstall
  Push $0
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Torrent" "" "Torrent"
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Torrent\DefaultIcon" "" "${LU_ICON}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Torrent\shell\open\command" "" '${LU_OPEN}'
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Magnet" "" "URL:Magnet"
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Magnet" "URL Protocol" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Magnet\DefaultIcon" "" "${LU_ICON}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Magnet\shell\open\command" "" '${LU_OPEN}'
  WriteRegNone SHELL_CONTEXT "Software\Classes\.torrent\OpenWithProgids" "LuDownloader.Torrent"
  WriteRegStr SHELL_CONTEXT "Software\LuDownloader\Capabilities" "ApplicationName" "Lu Downloader"
  WriteRegStr SHELL_CONTEXT "Software\LuDownloader\Capabilities" "ApplicationDescription" "Lu Downloader"
  WriteRegStr SHELL_CONTEXT "Software\LuDownloader\Capabilities\FileAssociations" ".torrent" "LuDownloader.Torrent"
  WriteRegStr SHELL_CONTEXT "Software\LuDownloader\Capabilities\UrlAssociations" "magnet" "LuDownloader.Magnet"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Lu Downloader" "Software\LuDownloader\Capabilities"

  ReadRegStr $0 HKCR ".torrent" ""
  ${if} $0 == ""
  ${orIf} $0 == "Torrent" ; 1.2.0 ve öncesinin kaydı
    WriteRegStr SHELL_CONTEXT "Software\Classes\.torrent" "" "LuDownloader.Torrent"
  ${endIf}
  ReadRegStr $0 HKCR "magnet\shell\open\command" ""
  ${if} $0 == ""
    WriteRegStr SHELL_CONTEXT "Software\Classes\magnet" "" "URL:Magnet"
    WriteRegStr SHELL_CONTEXT "Software\Classes\magnet" "URL Protocol" ""
    WriteRegStr SHELL_CONTEXT "Software\Classes\magnet\DefaultIcon" "" "${LU_ICON}"
    WriteRegStr SHELL_CONTEXT "Software\Classes\magnet\shell\open\command" "" '${LU_OPEN}'
  ${endIf}
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
  Pop $0
!macroend

!macro customUnInstall
  Push $0
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\magnet\shell\open\command" ""
  ${if} $0 == '${LU_OPEN}'
    DeleteRegKey SHELL_CONTEXT "Software\Classes\magnet"
  ${endIf}
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.torrent" ""
  ${if} $0 == "LuDownloader.Torrent"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.torrent" ""
  ${endIf}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.torrent\OpenWithProgids" "LuDownloader.Torrent"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\LuDownloader.Torrent"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\LuDownloader.Magnet"
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Lu Downloader"
  DeleteRegKey SHELL_CONTEXT "Software\LuDownloader"
  ; "Bilgisayarla birlikte başlat" kaydı: güncellemede kalır, kaldırmada silinir
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "${LU_RUN}\Run" "com.lu.downloader"
    DeleteRegValue HKCU "${LU_RUN}\Explorer\StartupApproved\Run" "com.lu.downloader"
  ${endIf}
  Pop $0
!macroend
