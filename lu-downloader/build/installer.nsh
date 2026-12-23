; .torrent dosyaları ve magnet bağlantıları (electron-builder "protocols" ayarını Windows'ta kullanmaz).
; Başka bir torrent programı kayıtlıysa ona dokunulmaz; Lu Downloader "Birlikte aç" listesinde ve
; Windows'un Varsayılan uygulamalar ekranında yine seçilebilir.
!define LU_OPEN '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
!define LU_ICON "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
!define LU_RUN "Software\Microsoft\Windows\CurrentVersion"

; electron-builder ile NSIS'in Türkçe kurulum metinlerinin bir kısmı eksik (İngilizce çıkıyor), bir kısmı yanlış yazılmış. Doğruları burada verilir.
!macro customHeader
  !pragma warning disable 6030 ; aynı metnin ikinci kez verilmesi: son verilen geçerlidir
  LangString chooseInstallationOptions ${LANG_TURKISH} "Kurulum Seçenekleri"
  LangString chooseUninstallationOptions ${LANG_TURKISH} "Kaldırma Seçenekleri"
  LangString whoShouldThisApplicationBeInstalledFor ${LANG_TURKISH} "Uygulama kimin için kurulsun?"
  LangString whichInstallationShouldBeRemoved ${LANG_TURKISH} "Hangi kurulum kaldırılsın?"
  LangString selectUserMode ${LANG_TURKISH} "Uygulama yalnızca sizin için ya da bu bilgisayarı kullanan herkes için kurulabilir."
  LangString whichInstallationRemove ${LANG_TURKISH} "Uygulama hem yalnızca sizin için hem de herkes için kurulmuş.$\r$\nKaldırmak istediğinizi seçin."
  LangString onlyForMe ${LANG_TURKISH} "Yalnızca &benim için"
  LangString forAll ${LANG_TURKISH} "Bu bilgisayarı kullanan &herkes için"
  LangString freshInstallForCurrent ${LANG_TURKISH} "Yalnızca sizin için kurulacak."
  LangString freshInstallForAll ${LANG_TURKISH} "Herkes için kurulacak. Yönetici izni istenir."
  ; Bunlardan sonra ayraç içinde klasör yazılır
  LangString perUserInstallExists ${LANG_TURKISH} "Yalnızca sizin için kurulu bir sürüm var "
  LangString perUserInstall ${LANG_TURKISH} "Yalnızca sizin için kurulu sürüm "
  LangString perMachineInstallExists ${LANG_TURKISH} "Herkes için kurulu bir sürüm var "
  LangString perMachineInstall ${LANG_TURKISH} "Herkes için kurulu sürüm "
  LangString reinstallUpgrade ${LANG_TURKISH} "Onun üzerine kurulacak."
  LangString uninstall ${LANG_TURKISH} "Kaldırılacak."
  LangString loginWithAdminAccount ${LANG_TURKISH} "Devam etmek için yönetici hesabıyla oturum açmanız gerekiyor."
  LangString installing ${LANG_TURKISH} "Kuruluyor, lütfen bekleyin..."
  LangString appRunning ${LANG_TURKISH} "${PRODUCT_NAME} açık.$\r$\nKapatmak için Tamam'ı tıklayın. Kapanmazsa elle kapatın."
  LangString appCannotBeClosed ${LANG_TURKISH} "${PRODUCT_NAME} kapatılamadı.$\r$\nElle kapatıp Yeniden Dene'yi tıklayın."
  LangString appClosing ${LANG_TURKISH} "${PRODUCT_NAME} kapatılıyor..."
  LangString areYouSureToUninstall ${LANG_TURKISH} "${PRODUCT_NAME} kaldırılsın mı?"
  LangString uninstallFailed ${LANG_TURKISH} "Eski sürümün dosyaları kaldırılamadı. Kurulumu yeniden çalıştırmayı deneyin."
  LangString decompressionFailed ${LANG_TURKISH} "Dosyalar açılamadı. Kurulumu yeniden çalıştırmayı deneyin."
  !ifndef BUILD_UNINSTALLER
    LangString MUI_TEXT_DIRECTORY_TITLE ${LANG_TURKISH} "Kurulum Dizini"
    LangString MUI_TEXT_DIRECTORY_SUBTITLE ${LANG_TURKISH} "$(^NameDA) programının kurulacağı dizini seçin."
    LangString MUI_TEXT_INSTALLING_SUBTITLE ${LANG_TURKISH} "$(^NameDA) kurulurken lütfen bekleyin."
    LangString MUI_TEXT_FINISH_INFO_TITLE ${LANG_TURKISH} "$(^NameDA) kuruldu"
    LangString MUI_TEXT_FINISH_INFO_TEXT ${LANG_TURKISH} "$(^NameDA) kullanıma hazır.$\r$\n$\r$\nSihirbazı kapatmak için Bitir düğmesine basın."
  !else
    LangString MUI_UNTEXT_WELCOME_INFO_TITLE ${LANG_TURKISH} "$(^NameDA) kaldırılacak"
    LangString MUI_UNTEXT_WELCOME_INFO_TEXT ${LANG_TURKISH} "Bu sihirbaz $(^NameDA) programını bilgisayarınızdan kaldırır. İndirdiğiniz dosyalar, indirme listeniz ve ayarlarınız kalır.$\r$\n$\r$\n$_CLICK"
    LangString MUI_UNTEXT_UNINSTALLING_SUBTITLE ${LANG_TURKISH} "$(^NameDA) kaldırılırken lütfen bekleyin."
    LangString MUI_UNTEXT_FINISH_TITLE ${LANG_TURKISH} "Kaldırma Tamamlandı"
    LangString MUI_UNTEXT_FINISH_INFO_TITLE ${LANG_TURKISH} "$(^NameDA) kaldırıldı"
    LangString MUI_UNTEXT_FINISH_INFO_TEXT ${LANG_TURKISH} "$(^NameDA) bilgisayarınızdan kaldırıldı.$\r$\n$\r$\nSihirbazı kapatmak için Bitir düğmesine basın."
  !endif
  !pragma warning default 6030
!macroend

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
  ; Güncellemede kalır, kaldırmada silinir: "Bilgisayarla birlikte başlat" kaydı, güncelleme için saklanan kurulum kopyası, sonradan inen video araçları
  ${ifNot} ${isUpdated}
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endIf}
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
    RMDir /r "$APPDATA\${PRODUCT_NAME}\araclar"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
    DeleteRegValue HKCU "${LU_RUN}\Run" "com.lu.downloader"
    DeleteRegValue HKCU "${LU_RUN}\Explorer\StartupApproved\Run" "com.lu.downloader"
    ; Electron'un Windows bildirimleri için açtığı kayıt: kimliği rastgele olduğundan gösterdiği dosyadan tanınır
    Push $1
    Push $2
    StrCpy $0 0
    ${do}
      EnumRegKey $1 HKCU "Software\Classes\CLSID" $0
      ${if} $1 == ""
        ${exitDo}
      ${endIf}
      ReadRegStr $2 HKCU "Software\Classes\CLSID\$1\LocalServer32" ""
      ${if} $2 == "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        DeleteRegKey HKCU "Software\Classes\CLSID\$1"
      ${else}
        IntOp $0 $0 + 1
      ${endIf}
    ${loop}
    Pop $2
    Pop $1
  ${endIf}
  Pop $0
!macroend
