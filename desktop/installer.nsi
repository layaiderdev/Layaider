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
!define MUI_FINISHPAGE_RUN_TEXT "Open Layaider using saved settings or set up this PC"
!define MUI_FINISHPAGE_RUN_FUNCTION Setup
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

AllowSkipFiles off
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LayaiderDesktop"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
Var NewRoot
Var OldRoot
Var Mutex
Var Previous

!macro Fail text
  MessageBox MB_ICONSTOP|MB_OK "${text}" /SD IDOK
  SetErrorLevel 1
  Abort
!macroend

!macro SingleSetup
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\LayaiderDesktopSetup") p .r0 ?e'
  Pop $1
  StrCpy $Mutex $0
  ${If} $Mutex == 0
  ${OrIf} $1 == 183
    !insertmacro Fail "Another Layaider setup is open. Close it before continuing."
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    !insertmacro Fail "Layaider Desktop requires 64-bit Windows."
  ${EndIf}
  !insertmacro SingleSetup
FunctionEnd

Function un.onInit
  !insertmacro SingleSetup
FunctionEnd

Function Setup
  Exec '"$NewRoot\py\pythonw.exe" -B -X utf8 "$NewRoot\desktop\host.py" open'
FunctionEnd

!macro StopDesktop
  ClearErrors
  ExecWait '"$NewRoot\py\pythonw.exe" -B -X utf8 "$NewRoot\desktop\host.py" stop-for-install' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    !insertmacro Fail "Could not confirm that Layaider stopped. Finish any active Git or Aider work, choose Stop server and exit, then run setup again."
  ${EndIf}
!macroend

; Reject junctions, links and missing directories before descending.
!macro SafeDirectory path
  System::Call 'kernel32::GetFileAttributesW(w "${path}") i .r9'
  IntOp $9 $9 & 0x410
  ${If} $9 == 16
!macroend

!macro Cleanup prefix
Function ${prefix}RemoveBuild
  !insertmacro SafeDirectory "$OldRoot"
    ; A setup tab or a Python process can outlive the management endpoint.
    ; If Windows still holds the module, leave this copy for the next pass.
    !insertmacro SafeDirectory "$OldRoot\py"
      ${If} ${FileExists} "$OldRoot\py\_bz2.pyd"
        ClearErrors
        Delete "$OldRoot\py\_bz2.pyd"
        ${If} ${Errors}
          DetailPrint "Leaving an in-use copy in $OldRoot"
          Return
        ${EndIf}
      ${EndIf}
    ${EndIf}
    !include "remove.nsh"
    Delete "$OldRoot\layaider-build.json"
    RMDir "$OldRoot"
  ${EndIf}
FunctionEnd

Function ${prefix}CleanupBuilds
  ; The first migration can also have a flat installation from an older release.
  ${If} ${FileExists} "$INSTDIR\desktop\host.py"
  ${AndIf} ${FileExists} "$INSTDIR\py\pythonw.exe"
  ${AndIf} ${FileExists} "$INSTDIR\git\cmd\git.exe"
    StrCpy $OldRoot "$INSTDIR"
    Call ${prefix}RemoveBuild
  ${EndIf}
  FindFirst $2 $3 "$INSTDIR\app-*"
  ${While} $3 != ""
    StrCpy $OldRoot "$INSTDIR\$3"
    ${If} $OldRoot != $NewRoot
    ${AndIf} $OldRoot != $Previous
    ${AndIf} ${FileExists} "$OldRoot\layaider-build.json"
      Call ${prefix}RemoveBuild
    ${EndIf}
    FindNext $2 $3
  ${EndWhile}
  FindClose $2
  ClearErrors
FunctionEnd
!macroend
!insertmacro Cleanup ""
!insertmacro Cleanup "un."

Section "Layaider"
  ReadRegStr $Previous HKCU "${APPKEY}" "InstallLocation"
  ; Reserve an unused directory even when repairing the very same version.
  CreateDirectory "$INSTDIR"
  StrCpy $1 0
  nextBuild:
    IntOp $1 $1 + 1
    StrCpy $NewRoot "$INSTDIR\app-$1"
    System::Call 'kernel32::CreateDirectoryW(w "$NewRoot", p 0) i .r0 ?e'
    Pop $4
    ${If} $0 == 0
      StrCmp $4 183 nextBuild
      !insertmacro Fail "Cannot create a new Layaider folder. Check free space and write access to $INSTDIR."
    ${EndIf}

  SetOutPath "$NewRoot"
  File /r "payload\*"
  ClearErrors
  ExecWait '"$NewRoot\py\pythonw.exe" -B -X utf8 "$NewRoot\desktop\host.py" verify-install' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    !insertmacro Fail "The new Layaider files failed verification. The previous shortcuts are unchanged. Check disk space and Windows Security history, then retry."
  ${EndIf}
  !insertmacro StopDesktop
  ClearErrors
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${If} ${Errors}
    !insertmacro Fail "Could not write the uninstaller. Close any other installer windows and try again."
  ${EndIf}
  ReadRegStr $0 HKCU "${RUNKEY}" "Layaider"
  ClearErrors
  ${If} $0 != ""
    WriteRegStr HKCU "${RUNKEY}" "Layaider" '"$NewRoot\py\pythonw.exe" -B -X utf8 "$NewRoot\desktop\host.py" wake'
  ${EndIf}
  WriteRegStr HKCU "Software\Classes\layaider" "" "URL:Layaider Desktop"
  WriteRegStr HKCU "Software\Classes\layaider" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\layaider\shell\open\command" "" '"$NewRoot\py\pythonw.exe" -B -X utf8 "$NewRoot\desktop\host.py" "%1"'
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "Layaider Desktop"
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$NewRoot"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$NewRoot\desktop\layaider.ico"
  CreateDirectory "$SMPROGRAMS\Layaider"
  CreateShortcut "$SMPROGRAMS\Layaider\Layaider.lnk" "$NewRoot\py\pythonw.exe" '-B -X utf8 "$NewRoot\desktop\host.py" open' "$NewRoot\desktop\layaider.ico"
  CreateShortcut "$SMPROGRAMS\Layaider\Desktop setup.lnk" "$NewRoot\py\pythonw.exe" '-B -X utf8 "$NewRoot\desktop\host.py" settings' "$NewRoot\desktop\layaider.ico"
  CreateShortcut "$DESKTOP\Layaider.lnk" "$NewRoot\py\pythonw.exe" '-B -X utf8 "$NewRoot\desktop\host.py" open' "$NewRoot\desktop\layaider.ico"
  ${If} ${Errors}
    !insertmacro Fail "Could not register all Layaider shortcuts. Run setup again to repair them."
  ${EndIf}
  Delete "$SMPROGRAMS\Layaider\Previous version.lnk"
  ${If} ${FileExists} "$Previous\layaider-build.json"
  ${AndIf} ${FileExists} "$Previous\desktop\host.py"
    CreateShortcut "$SMPROGRAMS\Layaider\Previous version.lnk" "$Previous\py\pythonw.exe" '-B -X utf8 "$Previous\desktop\host.py" open' "$Previous\desktop\layaider.ico"
  ${EndIf}
  Call CleanupBuilds
SectionEnd

Section "Uninstall"
  ReadRegStr $NewRoot HKCU "${APPKEY}" "InstallLocation"
  ${If} ${FileExists} "$NewRoot\desktop\host.py"
  ${AndIf} ${FileExists} "$NewRoot\py\pythonw.exe"
    !insertmacro StopDesktop
  ${EndIf}
  SetOutPath "$TEMP"
  DeleteRegValue HKCU "${RUNKEY}" "Layaider"
  DeleteRegKey HKCU "Software\Classes\layaider"
  DeleteRegKey HKCU "${APPKEY}"
  Delete "$SMPROGRAMS\Layaider\Previous version.lnk"
  Delete "$DESKTOP\Layaider.lnk"
  Delete "$SMPROGRAMS\Layaider\Layaider.lnk"
  Delete "$SMPROGRAMS\Layaider\Desktop setup.lnk"
  RMDir "$SMPROGRAMS\Layaider"
  StrCpy $NewRoot ""
  Call un.CleanupBuilds
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
