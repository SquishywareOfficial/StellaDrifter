!ifndef BUILD_UNINSTALLER
  !include "nsDialogs.nsh"
  !include "StrContains.nsh"
  Var StellaUpgradeFolder

  ; The finish-page checkbox controls creation. Uninstall uses the standard shortcut cleanup.
  !define DO_NOT_CREATE_DESKTOP_SHORTCUT
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CreateStellaDesktopShortcut"

  !macro customWelcomePage
    Page custom ShowStellaUpdatePage
  !macroend

  !macro customInstallMode
    Call FindStellaUpgradeFolder
    ${If} $StellaUpgradeFolder != ""
      ${If} $hasPerMachineInstallation == "1"
      ${AndIf} $hasPerUserInstallation == "0"
        StrCpy $isForceMachineInstall "1"
      ${ElseIf} $hasPerUserInstallation == "1"
      ${AndIf} $hasPerMachineInstallation == "0"
        StrCpy $isForceCurrentInstall "1"
      ${EndIf}
    ${EndIf}
  !macroend

  !macro customPageAfterChangeDir
    !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipStellaDirectoryForUpgrade
    !insertmacro MUI_PAGE_DIRECTORY
    !define MUI_PAGE_CUSTOMFUNCTION_PRE PrepareStellaInstallDirectory
  !macroend

  !macro customHeader
    Function FindStellaUpgradeFolder
      ReadRegStr $StellaUpgradeFolder SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $StellaUpgradeFolder != $INSTDIR
      ${OrIfNot} ${FileExists} "$StellaUpgradeFolder\${APP_EXECUTABLE_FILENAME}"
      ${OrIfNot} ${FileExists} "$StellaUpgradeFolder\${UNINSTALL_FILENAME}"
        StrCpy $StellaUpgradeFolder ""
      ${EndIf}
    FunctionEnd

    Function ShowStellaUpdatePage
      ${If} ${UAC_IsInnerInstance}
      ${OrIf} ${isUpdated}
        Abort
      ${EndIf}
      Call FindStellaUpgradeFolder
      ${If} $StellaUpgradeFolder == ""
      ${OrIf} $hasPerMachineInstallation == $hasPerUserInstallation
        Abort
      ${EndIf}

      !insertmacro MUI_HEADER_TEXT "Update Stella Drifter" "Use the existing installation"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == "error"
        MessageBox MB_OK|MB_ICONSTOP "Setup could not open the update page."
        Quit
      ${EndIf}
      ${NSD_CreateLabel} 0u 0u 100% 24u "Update Stella Drifter to ${VERSION} in this folder."
      Pop $0
      ${NSD_CreateLabel} 0u 30u 100% 40u "$StellaUpgradeFolder"
      Pop $0
      GetDlgItem $0 $HWNDPARENT 1
      ${NSD_SetText} $0 "Update"
      nsDialogs::Show
    FunctionEnd

    Function SkipStellaDirectoryForUpgrade
      Call FindStellaUpgradeFolder
      ${If} $StellaUpgradeFolder != ""
      ${OrIf} ${isUpdated}
        Abort
      ${EndIf}
    FunctionEnd

    Function PrepareStellaInstallDirectory
      Call FindStellaUpgradeFolder
      ${If} $StellaUpgradeFolder == ""
        ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
        ${If} $0 == ""
          StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
        ${EndIf}
      ${EndIf}
    FunctionEnd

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
