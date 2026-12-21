; Separate identity, registry, installation and shortcuts for Envora 1.2.
; Both old updaters spawn NSIS before their process has fully exited.
; Never let a silent installer force-close a second active workspace.
Function WaitForEnvoraExit
  Exch $R0
  Push $R1
  Push $R2
  StrCpy $R1 150
  wait_lock:
    IfFileExists "$R0" 0 released
    ClearErrors
    FileOpen $R2 "$R0" r
    IfErrors busy
    FileClose $R2
    Goto released
  busy:
    Sleep 100
    IntOp $R1 $R1 - 1
    IntCmp $R1 0 timeout wait_lock wait_lock
  timeout:
    MessageBox MB_ICONSTOP|MB_OK "请先从托盘退出正在运行的 Envora，再重新安装更新。数据已保留。" /SD IDOK
    Abort
  released:
    ClearErrors
    Pop $R2
    Pop $R1
    Pop $R0
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Push "$APPDATA\EnvoraDesktop\instance-lock\lockfile"
  Call WaitForEnvoraExit
  ; Refuse to overlay a previous edition even for custom /D installs.
  ${If} ${FileExists} "$INSTDIR\resources\app.asar"
  ${OrIf} ${FileExists} "$INSTDIR\envora-tauri.exe"
  ${OrIf} ${FileExists} "$INSTDIR\local-environments\workspace.sqlite"
  ${OrIf} ${FileExists} "$INSTDIR\local-environments\workspace.data"
  ${OrIf} ${FileExists} "$INSTDIR\workspace.key"
    MessageBox MB_ICONSTOP|MB_OK "请为 Envora 1.2 选择独立安装目录，不能覆盖已有软件或工作区。" /SD IDOK
    Abort
  ${EndIf}
  ReadRegStr $0 SHCTX "${MANUPRODUCTKEY}" ""
  ${If} $0 != $INSTDIR
    FindFirst $R5 $R6 "$INSTDIR\*.*"
    ${While} $R6 != ""
      ${If} $R6 != "."
      ${AndIf} $R6 != ".."
        FindClose $R5
        MessageBox MB_ICONSTOP|MB_OK "请使用空目录安装 Envora 1.2。" /SD IDOK
        Abort
      ${EndIf}
      FindNext $R5 $R6
    ${EndWhile}
    FindClose $R5
  ${EndIf}
  ClearErrors
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; electron-updater sends --updated /S --force-run, whereas the built-in
  ; Tauri .onInstSuccess handler only restarts for /R.
  ${If} ${Silent}
    ${GetOptions} $InstallerArgs "--force-run" $0
    ${IfNot} ${Errors}
      ${GetOptions} $InstallerArgs "/R" $0
      ${If} ${Errors}
        ClearErrors
        nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
      ${EndIf}
    ${EndIf}
    ClearErrors
  ${EndIf}
!macroend
