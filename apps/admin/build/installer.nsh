; Force-closes any running Vade Launcher background/tray instance before NSIS
; copies or removes files, preventing NSIS error ": 2" on upgrades.
!macro _vadeStopRunningApp
  nsExec::ExecToLog 'taskkill /F /IM "Vade Launcher.exe" /T'
  Sleep 1000
!macroend

!macro customInit
  !insertmacro _vadeStopRunningApp
!macroend

!macro customUnInit
  !insertmacro _vadeStopRunningApp
!macroend

!macro customCheckAppRunning
  !insertmacro _vadeStopRunningApp
!macroend

; Uninstallers of 0.9.0 and older fail NSIS's own integrity check ("Installer integrity check has failed"): the build
; extracted them without the uninstaller icon patch, so their CRC never matched (fixed in scripts/nsisUninstaller.mjs).
; Upgrading runs the old uninstaller first; when it fails, run it once more with /NCRC (skips only that check - the
; file is otherwise complete), with the same arguments electron-builder used. Then the stock result handling.
!macro _vadeRetryOldUninstallerNoCrc ROOT_KEY
  ${if} $R0 != 0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    !insertmacro readReg $R1 "${ROOT_KEY}" "${UNINSTALL_REGISTRY_KEY}" UninstallString
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${if} $R1 == ""
        !insertmacro readReg $R1 "${ROOT_KEY}" "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
      ${endif}
    !endif
    !insertmacro GetInQuotes $R2 "$R1"
    ${if} $R2 != ""
    ${andIf} ${FileExists} "$R2"
      Push $R2
      Call GetFileParent
      Pop $R3
      ${if} $installMode == "CurrentUser"
      ${orIf} "${ROOT_KEY}" == "HKEY_CURRENT_USER"
        StrCpy $R4 "/currentuser"
      ${else}
        StrCpy $R4 "/allusers"
      ${endif}
      DetailPrint `Old uninstaller failed ($R0): retrying without its integrity check (/NCRC).`
      ClearErrors
      ExecWait '"$PLUGINSDIR\old-uninstaller.exe" /S /NCRC /KEEP_APP_DATA $R4 --updated _?=$R3' $R0
      ${if} ${Errors}
        ClearErrors
        ExecWait '"$R2" /S /NCRC /KEEP_APP_DATA $R4 --updated _?=$R3' $R0
      ${endif}
    ${endif}
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
  ${endif}
!macroend

; Same as electron-builder's handleUninstallResult, plus the /NCRC retry above.
!macro _vadeUnInstallCheck ROOT_KEY
  ${if} ${Errors}
    DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  ${else}
    !insertmacro _vadeRetryOldUninstallerNoCrc "${ROOT_KEY}"
    ${if} $R0 != 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
      DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
      SetErrorLevel 2
      Quit
    ${endif}
  ${endif}
!macroend

!macro customUnInstallCheck
  !insertmacro _vadeUnInstallCheck SHELL_CONTEXT
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro _vadeUnInstallCheck HKEY_CURRENT_USER
!macroend
