; .torrent dosyaları ve magnet bağlantıları (electron-builder "protocols" ayarını Windows'ta kullanmaz).
; Başka bir torrent programı kayıtlıysa ona dokunulmaz; Lu Downloader "Birlikte aç" listesinde yine görünür.
!define LU_OPEN '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'

!macro customInstall
  Push $0
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Torrent" "" "Torrent"
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Torrent\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\LuDownloader.Torrent\shell\open\command" "" '${LU_OPEN}'
  WriteRegNone SHELL_CONTEXT "Software\Classes\.torrent\OpenWithProgids" "LuDownloader.Torrent"
  ReadRegStr $0 HKCR ".torrent" ""
  ${if} $0 == ""
  ${orIf} $0 == "Torrent" ; 1.2.0 ve öncesinin kaydı
    WriteRegStr SHELL_CONTEXT "Software\Classes\.torrent" "" "LuDownloader.Torrent"
  ${endIf}
  ReadRegStr $0 HKCR "magnet\shell\open\command" ""
  ${if} $0 == ""
    WriteRegStr SHELL_CONTEXT "Software\Classes\magnet" "" "URL:Magnet"
    WriteRegStr SHELL_CONTEXT "Software\Classes\magnet" "URL Protocol" ""
    WriteRegStr SHELL_CONTEXT "Software\Classes\magnet\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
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
  Pop $0
!macroend
