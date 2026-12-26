; Installs for this person only, so Windows doesn't ask for an administrator.
Unicode true
SetCompressor /SOLID lzma
Name "Pixvids"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Pixvids"
RequestExecutionLevel user
!include MUI2.nsh
!include FileFunc.nsh
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Pixvids.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Pixvids"
VIAddVersionKey "FileDescription" "Pixvids installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "128bit"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Pixvids"

Section
  SetOutPath "$INSTDIR"
  ; An old version is replaced whole. Videos and settings live elsewhere, in AppData\Roaming\Pixvids.
  RMDir /r "$INSTDIR\resources"
  File /r "${APP}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Pixvids.lnk" "$INSTDIR\Pixvids.exe"
  CreateShortcut "$DESKTOP\Pixvids.lnk" "$INSTDIR\Pixvids.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Pixvids"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "128bit"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Pixvids.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\Pixvids.lnk"
  Delete "$DESKTOP\Pixvids.lnk"
  IfFileExists "$INSTDIR\Pixvids.exe" 0 +2
    RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
  MessageBox MB_OK "Pixvids is removed. Your videos and clips are still in $APPDATA\Pixvids. Delete that folder if you don't want them." /SD IDOK
SectionEnd
