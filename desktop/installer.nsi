Unicode True
RequestExecutionLevel user
Name "Layaider Desktop"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Layaider"
SetCompressor zlib
Icon "payload\desktop\layaider.ico"
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open desktop setup and choose the IP, port and repository folder"
!define MUI_FINISHPAGE_RUN_FUNCTION Setup
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Layaider Desktop requires 64-bit Windows."
    Abort
  ${EndIf}
FunctionEnd

Function Setup
  Exec '"$INSTDIR\py\pythonw.exe" -B -X utf8 "$INSTDIR\desktop\host.py" settings'
FunctionEnd

!macro stopDesktop
  ${If} ${FileExists} "$INSTDIR\desktop\host.py"
    ExecWait '"$INSTDIR\py\pythonw.exe" -B -X utf8 "$INSTDIR\desktop\host.py" stop' $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "Close the Layaider server from Desktop setup and try again."
      Abort
    ${EndIf}
  ${EndIf}
!macroend

Section "Layaider"
  !insertmacro stopDesktop
  SetOutPath "$INSTDIR"
  File /r "payload\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Classes\layaider" "" "URL:Layaider Desktop"
  WriteRegStr HKCU "Software\Classes\layaider" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\layaider\shell\open\command" "" '"$INSTDIR\py\pythonw.exe" -B -X utf8 "$INSTDIR\desktop\host.py" "%1"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LayaiderDesktop" "DisplayName" "Layaider Desktop"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LayaiderDesktop" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LayaiderDesktop" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LayaiderDesktop" "DisplayIcon" "$INSTDIR\desktop\layaider.ico"
  CreateDirectory "$SMPROGRAMS\Layaider"
  CreateShortcut "$SMPROGRAMS\Layaider\Layaider.lnk" "$INSTDIR\py\pythonw.exe" '-B -X utf8 "$INSTDIR\desktop\host.py" open' "$INSTDIR\desktop\layaider.ico"
  CreateShortcut "$SMPROGRAMS\Layaider\Desktop setup.lnk" "$INSTDIR\py\pythonw.exe" '-B -X utf8 "$INSTDIR\desktop\host.py" settings' "$INSTDIR\desktop\layaider.ico"
  CreateShortcut "$DESKTOP\Layaider.lnk" "$INSTDIR\py\pythonw.exe" '-B -X utf8 "$INSTDIR\desktop\host.py" open' "$INSTDIR\desktop\layaider.ico"
SectionEnd

Section "Uninstall"
  !insertmacro stopDesktop
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Layaider"
  DeleteRegKey HKCU "Software\Classes\layaider"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LayaiderDesktop"
  Delete "$DESKTOP\Layaider.lnk"
  Delete "$SMPROGRAMS\Layaider\Layaider.lnk"
  Delete "$SMPROGRAMS\Layaider\Desktop setup.lnk"
  RMDir "$SMPROGRAMS\Layaider"
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
