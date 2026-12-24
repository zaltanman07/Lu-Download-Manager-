; .torrent dosyaları ve magnet bağlantıları (electron-builder "protocols" ayarını Windows'ta kullanmaz).
; Başka bir torrent programı kayıtlıysa ona dokunulmaz; Lu Downloader "Birlikte aç" listesinde ve
; Windows'un Varsayılan uygulamalar ekranında yine seçilebilir.
!define LU_OPEN '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
!define LU_ICON "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
!define LU_RUN "Software\Microsoft\Windows\CurrentVersion"

; electron-builder ile NSIS'in Türkçe kurulum metinlerinin bir kısmı eksik (İngilizce çıkıyor), bir kısmı yanlış yazılmış. Doğruları burada verilir.
; Kenar resmi (installerSidebar.bmp) ekran ölçeğine göre çizilmişiyle değişir: Windows'un kendi büyüttüğünde logonun kenarları tırtıklı kalıyordu
!ifdef BUILD_UNINSTALLER
  !define LU_KENAR un.luKenar
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.luKenar
!else
  !define LU_KENAR luKenar
  !define MUI_CUSTOMFUNCTION_GUIINIT luKenar
!endif
!macro luKenarIslevi ad
  Function ${ad}
    System::Call 'user32::GetDC(p 0) p .r1'
    System::Call 'gdi32::GetDeviceCaps(p r1, i 88) i .r0' ; ekranın yatay nokta sıklığı: 96 = %100
    System::Call 'user32::ReleaseDC(p 0, p r1)'
    ${If} $0 > 180
      File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${BUILD_RESOURCES_DIR}\kenar-200.bmp"
    ${ElseIf} $0 > 156
      File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${BUILD_RESOURCES_DIR}\kenar-175.bmp"
    ${ElseIf} $0 > 132
      File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${BUILD_RESOURCES_DIR}\kenar-150.bmp"
    ${ElseIf} $0 > 108
      File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${BUILD_RESOURCES_DIR}\kenar-125.bmp"
    ${EndIf}
  FunctionEnd
!macroend

!macro customHeader
  ManifestDPIAware true ; yoksa Windows %125 ve üstü ekran ölçeğinde pencereyi resim gibi büyütür, yazılar bulanık çıkar
  !insertmacro luKenarIslevi ${LU_KENAR}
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

    ; Üzerine kurulurken ve güncellemede eski sürüm önce geçici klasöre taşınır, NSIS orayı çıkarken bir kez siler. O sırada tutulan dosya (customUnInstall'a bakın) orada kalırdı.
    Function un.onUninstSuccess
      Push $0
      StrCpy $0 0
      ${do}
        RMDir /r "$PLUGINSDIR\old-install"
        ${ifNot} ${FileExists} "$PLUGINSDIR\old-install\*.*"
          ${exitDo}
        ${endIf}
        Sleep 500
        IntOp $0 $0 + 1
      ${loopUntil} $0 >= 30
      ClearErrors
      Pop $0
    FunctionEnd
  !endif
  !pragma warning default 6030
!macroend

; "Uygulama açık mı?" electron-builder bunu PowerShell'e soruyor: bir güncellemede altı kez açılıyor, yavaş bilgisayarda dakikalar sürüyor, kimi
; bilgisayarda da engelli. Burada açık süreçler doğrudan Windows'tan okunur.
; $R0: kurulum klasöründen çalışan uygulamanın süreç sayısı. KAPAT 1 ise bu süreçler sonlandırılır.
!macro luSurecler KAPAT
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  StrCpy $R0 0
  System::Call 'kernel32::GetLongPathNameW(w "$INSTDIR\${APP_EXECUTABLE_FILENAME}", w .r6, i ${NSIS_MAX_STRLEN}) i.r5'
  ${if} $5 <> 0
    System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p.r0'
    System::Call '*(i 556, i 0, i 0, p 0, i 0, i 0, i 0, i 0, i 0, &w260) p.r1' ; PROCESSENTRY32W
    System::Call 'kernel32::Process32FirstW(p r0, p r1) i.r2'
    ${doWhile} $2 <> 0
      System::Call '*$1(i, i, i.r3, p, i, i, i, i, i, &w260.r4)'
      ${if} $4 == "${APP_EXECUTABLE_FILENAME}"
        System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r3) p.r5' ; yalnızca yolunu sormak için
        ${if} $5 == 0 ; başka bir Windows kullanıcısının süreci: yönetici, hata ayıklama yetkisini açınca görebilir
          System::Call '*(i 1, i 0, i 0, i 2) p.r4' ; TOKEN_PRIVILEGES
          IntOp $5 $4 + 4
          System::Call 'advapi32::LookupPrivilegeValueW(p 0, w "SeDebugPrivilege", p r5)'
          System::Call 'kernel32::GetCurrentProcess() p.r5'
          System::Call 'advapi32::OpenProcessToken(p r5, i 0x20, *p .r5)'
          System::Call 'advapi32::AdjustTokenPrivileges(p r5, i 0, p r4, i 0, p 0, p 0)'
          System::Call 'kernel32::CloseHandle(p r5)'
          System::Free $4
          System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r3) p.r5'
        ${endIf}
        ${if} $5 <> 0
          StrCpy $4 ""
          System::Call 'kernel32::QueryFullProcessImageNameW(p r5, i 0, w .r4, *i ${NSIS_MAX_STRLEN})'
          System::Call 'kernel32::CloseHandle(p r5)'
          System::Call 'kernel32::GetLongPathNameW(w r4, w .r4, i ${NSIS_MAX_STRLEN})'
          ${if} $4 == $6
            IntOp $R0 $R0 + 1
            !if ${KAPAT} == 1
              ; Son saniyede eklenen bağlantı ve inen kısım kaybolmasın: Windows'un oturum kapanırken gönderdiği iletiler yollanır, uygulama kaydını yazıp yanıtlar
              StrCpy $4 0
              ${do}
                System::Call 'user32::FindWindowExW(p 0, p r4, w "Chrome_WidgetWin_1", p 0) p.r4'
                ${if} $4 = 0
                  ${exitDo}
                ${endIf}
                System::Call 'user32::GetWindowThreadProcessId(p r4, *i .r5)'
                ${if} $5 = $3
                  System::Call 'user32::SendMessageTimeoutW(p r4, i 0x11, p 0, p 1, i 2, i 8000, *p .r5)' ; WM_QUERYENDSESSION, ENDSESSION_CLOSEAPP
                  System::Call 'user32::SendMessageTimeoutW(p r4, i 0x16, p 1, p 1, i 2, i 8000, *p .r5)' ; WM_ENDSESSION
                ${endIf}
              ${loop}
              System::Call 'kernel32::OpenProcess(i 1, i 0, i r3) p.r5'
              System::Call 'kernel32::TerminateProcess(p r5, i 1)'
              System::Call 'kernel32::CloseHandle(p r5)'
            !endif
          ${endIf}
        ${endIf}
      ${endIf}
      System::Call 'kernel32::Process32NextW(p r0, p r1) i.r2'
    ${loop}
    System::Free $1
    System::Call 'kernel32::CloseHandle(p r0)'
  ${endIf}
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro customCheckAppRunning
  !insertmacro luSurecler 0
  ${if} $R0 <> 0
    StrCpy $R1 0
    ${if} ${isUpdated} ; uygulama kendisi kapanıyor, kaydını bitirmesi beklenir
      ${do}
        Sleep 200
        !insertmacro luSurecler 0
        IntOp $R1 $R1 + 1
        ${if} $R0 == 0
        ${orIf} $R1 >= 75
          ${exitDo}
        ${endIf}
      ${loop}
    ${elseIf} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDCANCEL`
      Quit
    ${endIf}
    StrCpy $R1 0
    ${doWhile} $R0 <> 0
      ${if} $R1 >= 10 ; yönetici olarak çalıştırılmış olabilir
        ${if} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDCANCEL`
          Quit
        ${endIf}
        StrCpy $R1 0
      ${endIf}
      DetailPrint "$(appClosing)"
      !insertmacro luSurecler 1
      Sleep 300
      !insertmacro luSurecler 0
      IntOp $R1 $R1 + 1
    ${loop}
  ${endIf}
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
    ; Uygulama az önce kapandıysa dosyalarını antivirüs ya da (ARM'da) Windows'un çeviricisi birkaç saniye tutabilir. electron-builder bir kez dener,
    ; tutulan dosya diskte kalırdı; burada bırakılana dek (en çok 15 sn) yeniden denenir.
    SetOutPath $TEMP
    StrCpy $0 0
    ${do}
      RMDir /r $INSTDIR
      ${ifNot} ${FileExists} "$INSTDIR\*.exe"
      ${andIfNot} ${FileExists} "$INSTDIR\*.dll"
      ${andIfNot} ${FileExists} "$INSTDIR\resources\*.*"
        ${exitDo}
      ${endIf}
      Sleep 500
      IntOp $0 $0 + 1
    ${loopUntil} $0 >= 30
    ClearErrors
  ${endIf}
  Pop $0
!macroend
