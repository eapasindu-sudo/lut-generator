; CopyCat for DaVinci Resolve Studio — installer
; Installs the Workflow Integration plugin for all users (Resolve reads it from ProgramData).
Unicode true
!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!define PLUGIN_ID "com.eapasindu.copycat"
!define RESOLVE_SUPPORT "$COMMONAPPDATA\Blackmagic Design\DaVinci Resolve\Support"

Name "CopyCat for DaVinci Resolve"
OutFile "dist\CopyCat-Resolve-Setup-${VERSION}.exe"
RequestExecutionLevel admin
InstallDir "${RESOLVE_SUPPORT}\Workflow Integration Plugins\${PLUGIN_ID}"
ShowInstDetails show

Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Function .onInit
  SetShellVarContext all
FunctionEnd
Function un.onInit
  SetShellVarContext all
FunctionEnd

Section "Install"
  SetShellVarContext all
  ; fresh copy of the plugin
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "build\plugin\*.*"

  ; Resolve's own JavaScript bridge (ships with Resolve Studio)
  StrCpy $0 "${RESOLVE_SUPPORT}\Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node"
  IfFileExists "$0" 0 +3
    CopyFiles /SILENT "$0" "$INSTDIR"
    Goto +2
    MessageBox MB_ICONEXCLAMATION "WorkflowIntegration.node hambune na.$\r$\nDaVinci Resolve STUDIO install karala thiyenawada balanna (free version eke Workflow Integrations na)."

  ; folder for CopyCat's input LUTs, writable by normal users
  CreateDirectory "${RESOLVE_SUPPORT}\LUT\CopyCat"
  nsExec::ExecToLog 'icacls "${RESOLVE_SUPPORT}\LUT\CopyCat" /grant *S-1-5-32-545:(OI)(CI)M /T'

  WriteUninstaller "$INSTDIR\Uninstall-CopyCat.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\CopyCatResolve" "DisplayName" "CopyCat for DaVinci Resolve"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\CopyCatResolve" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\CopyCatResolve" "Publisher" "eapasindu-sudo"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\CopyCatResolve" "UninstallString" '"$INSTDIR\Uninstall-CopyCat.exe"'
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\CopyCatResolve" "NoModify" 1
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\CopyCatResolve" "NoRepair" 1

  MessageBox MB_ICONINFORMATION "CopyCat install una.$\r$\n$\r$\nDaVinci Resolve Studio eka restart karala:$\r$\nWorkspace > Workflow Integrations > CopyCat"
SectionEnd

Section "Uninstall"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\CopyCatResolve"
SectionEnd
