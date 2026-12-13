!ifndef BUILD_UNINSTALLER
  ; The finish-page checkbox controls creation. Uninstall uses the standard shortcut cleanup.
  !define DO_NOT_CREATE_DESKTOP_SHORTCUT
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CreateStellaDesktopShortcut"

  !macro customHeader
    Function CreateStellaDesktopShortcut
      SetOutPath "$INSTDIR"
      ClearErrors
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ${If} ${Errors}
        ClearErrors
        MessageBox MB_OK|MB_ICONEXCLAMATION "Windows could not create the Stella Drifter desktop shortcut."
      ${Else}
        WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
        System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
      ${EndIf}
    FunctionEnd
  !macroend
!endif

!macro customUnInstall
  ${IfNot} ${isUpdated}
    ReadRegStr $0 HKCU "Control Panel\Desktop" "SCRNSAVE.EXE"
    ${If} $0 != ""
      GetFullPathName /SHORT $1 "$INSTDIR\Stella Drifter.scr"
      ${If} $0 == "$INSTDIR\Stella Drifter.scr"
      ${OrIf} $0 == '$\"$INSTDIR\Stella Drifter.scr$\"'
      ${OrIf} $0 == $1
        DeleteRegValue HKCU "Control Panel\Desktop" "SCRNSAVE.EXE"
        System::Call 'user32::SystemParametersInfoW(i 0x11, i 0, p 0, i 3)'
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
