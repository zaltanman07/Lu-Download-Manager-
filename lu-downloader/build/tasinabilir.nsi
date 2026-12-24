; Taşınabilir sürümün açılış betiği; electron-builder'ın portable.nsi dosyasının yerine geçer (build/tasinabilir.js koyar).
; Asıl betik her tıklamada paketi baştan açıyordu: uygulama saatin yanındayken .exe'ye yeniden tıklanınca da, üstelik açık olanın dosyalarını silmeye çalışarak.
;  - Uygulama açıksa pakete dokunulmaz; tıklama ve verilen bağlantı açık olana iletilir.
;  - Art arda tıklanınca ikinci kopya ilkinin açılmasını bekler.
;  - Kapanırken kendini "--yeniden" ile açtıran uygulamanın önce bitmesi beklenir.
;  - Paket doğrudan yerine açılır; asıl betik önce başka klasöre açıp sonra kopyalıyordu.
;  - Uygulamaya kendi değişkenleri verilir (src/main/main.js okuyup siler). Asıl betiğin PORTABLE_EXECUTABLE_* değişkenleri uygulamanın açtığı başka programlara da
;    geçiyor, Electron'la yazılmış olanlar kendini taşınabilir sanıyordu.
!include "common.nsh"

CRCCheck off
ManifestDPIAware true ; uyarı penceresi yüksek ekran ölçeğinde bulanık çıkmasın
WindowIcon Off
AutoCloseWindow True
RequestExecutionLevel ${REQUEST_EXECUTION_LEVEL}

!ifndef APP_64
  !error "yalnızca 64 bit paket açılabiliyor"
!endif
!define LU_EXE "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
!define LU_OPENED "$INSTDIR\acik" ; uygulama tek kopya kilidini alınca yazar (src/main/main.js)

; Açık olan uygulamaya haber verir: aynı klasörden çalıştırılan ikinci kopya bağlantıyı iletip hemen kapanır
!macro luTell
  System::Call 'kernel32::SetEnvironmentVariable(t "LU_HABER", t "1")'
  System::Call 'user32::AllowSetForegroundWindow(i -1)' ; açık olanın penceresi öne gelebilsin
  SetOutPath $R7
  Exec '"${LU_EXE}" $R0'
  Quit
!macroend

Function .onInit
  SetSilent silent
  !insertmacro check64BitAndSetRegView
FunctionEnd

Section
  InitPluginsDir
  System::Call 'kernel32::GetCurrentDirectory(i ${NSIS_MAX_STRLEN}, t .R7)' ; "Lu.exe film.torrent" gibi göreli yollar buna göre
  ${StdUtils.GetAllParameters} $R0 0
  ${StdUtils.TestParameter} $R1 "yeniden"
  ; Veriler .exe'nin yanında durduğu için her klasör ayrı bir uygulamadır. Aynı klasöre kısa adıyla (BELGEL~1) ya da başka harf büyüklüğüyle de girilmiş olabilir.
  System::Call 'kernel32::GetLongPathName(t "$EXEDIR", t .R6, i ${NSIS_MAX_STRLEN})'
  ${If} $R6 == ""
    StrCpy $R6 $EXEDIR
  ${EndIf}
  System::Call 'kernel32::SetEnvironmentVariable(t "LU_TASINABILIR", t "$R6\$EXEFILE")'
  System::Call 'user32::CharLower(t R6 R6)'
  ${StdUtils.HashText} $R2 "MD5-128" "$R6"
  StrCpy $INSTDIR "$TEMP\LuDownloader-$R2"

  StrCpy $R3 0
  ${Do}
    System::Call 'kernel32::CreateMutex(p 0, i 0, t "LuDownloader-$R2") p .R4 ?e'
    Pop $R5
    ${If} $R5 <> 183 ; ERROR_ALREADY_EXISTS: bu klasörden açılmış ya da açılmakta olan başka kopya var
    ${AndIf} $R5 <> 5 ; ERROR_ACCESS_DENIED: o kopya yönetici olarak açılmış
      ${ExitDo}
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p R4)'
    ${If} $R1 != "true"
    ${AndIf} ${FileExists} "${LU_OPENED}"
      !insertmacro luTell
    ${EndIf}
    IntOp $R3 $R3 + 1
    ${If} $R3 > 480 ; iki dakika
      Quit
    ${EndIf}
    Sleep 250
  ${Loop}

  ; Bu betik Görev Yöneticisi'nden kapatılmış, uygulama sürüyor olabilir: çalışan programın dosyası yazmaya açılamaz
  ${If} ${FileExists} "${LU_OPENED}"
  ${AndIf} ${FileExists} "${LU_EXE}"
    ClearErrors
    FileOpen $R6 "${LU_EXE}" a
    ${If} ${Errors}
      !insertmacro luTell
    ${EndIf}
    FileClose $R6
  ${EndIf}

  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  SetCompress off
  File "/oname=$PLUGINSDIR\paket.7z" "${APP_64}"
  SetCompress auto
  Nsis7z::Extract "$PLUGINSDIR\paket.7z"
  Delete "$PLUGINSDIR\paket.7z"
  System::Call 'kernel32::SetEnvironmentVariable(t "LU_KLASOR", t R7)'
  SetOutPath $EXEDIR ; bu betik uygulama kapanana dek sürer; tıklanan .torrent dosyasının klasöründe dursa Windows orayı sildirmezdi
  ${If} ${FileExists} "${LU_EXE}"
    ExecWait '"${LU_EXE}" $R0' $0
    SetErrorLevel $0
  ${Else}
    System::Call 'kernel32::GetUserDefaultUILanguage() i .R8'
    ${If} $R8 = 1055
      MessageBox MB_OK|MB_ICONEXCLAMATION "Lu Downloader açılamadı. Geçici klasörde yer kalmamış ya da oraya yazılamıyor:$\r$\n$TEMP"
    ${Else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "Lu Downloader could not start. The temporary folder is full or not writable:$\r$\n$TEMP"
    ${EndIf}
  ${EndIf}

  Delete "${LU_OPENED}"
  ${For} $R3 1 20 ; uygulamanın yan süreçleri bir an daha sürebilir
    RMDir /r "$INSTDIR"
    ${IfNot} ${FileExists} "$INSTDIR\*.*"
      ${ExitFor}
    ${EndIf}
    Sleep 250
  ${Next}
SectionEnd
