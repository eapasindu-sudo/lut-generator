; CopyCat for DaVinci Resolve Studio — Inno Setup installer
; Resolve only loads Workflow Integration plugins from ProgramData, so this needs admin.
#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#define ResolveSupport "{commonappdata}\Blackmagic Design\DaVinci Resolve\Support"

[Setup]
AppId=CopyCatResolvePlugin
AppName=CopyCat for DaVinci Resolve
AppVersion={#AppVersion}
AppVerName=CopyCat for DaVinci Resolve {#AppVersion}
AppPublisher=eapasindu-sudo
AppPublisherURL=https://github.com/eapasindu-sudo/lut-generator
AppSupportURL=https://github.com/eapasindu-sudo/lut-generator/issues
AppUpdatesURL=https://github.com/eapasindu-sudo/lut-generator/releases
AppCopyright=Copyright (C) 2026 eapasindu-sudo
VersionInfoVersion={#AppVersion}
VersionInfoCompany=eapasindu-sudo
VersionInfoDescription=CopyCat plugin installer for DaVinci Resolve Studio
VersionInfoProductName=CopyCat for DaVinci Resolve
VersionInfoProductVersion={#AppVersion}
VersionInfoCopyright=Copyright (C) 2026 eapasindu-sudo
DefaultDirName={#ResolveSupport}\Workflow Integration Plugins\com.eapasindu.copycat
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=dist
OutputBaseFilename=CopyCat-Resolve-Setup-{#AppVersion}
SetupIconFile=..\build\icon.ico
UninstallDisplayIcon={app}\app\icon.ico
UninstallDisplayName=CopyCat for DaVinci Resolve
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; never let the installer close DaVinci Resolve
CloseApplications=no
RestartApplications=no

[Messages]
FinishedLabel=CopyCat install una.%n%nDaVinci Resolve Studio eka restart karala Workspace > Workflow Integrations > CopyCat open karanna.

[Dirs]
; CopyCat writes its input-transform LUTs here
Name: "{#ResolveSupport}\LUT\CopyCat"; Permissions: users-modify

[InstallDelete]
; clean old app files on update (keeps WorkflowIntegration.node, which Resolve may have loaded)
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\vendor"

[Files]
Source: "build\plugin\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\build\icon.ico"; DestDir: "{app}\app"; Flags: ignoreversion
; Resolve Studio's own JavaScript bridge
Source: "{#ResolveSupport}\Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node"; DestDir: "{app}"; Flags: external skipifsourcedoesntexist onlyifdoesntexist

[Code]
function InitializeSetup(): Boolean;
begin
  Result := True;
  if not FileExists(ExpandConstant('{commonappdata}\Blackmagic Design\DaVinci Resolve\Support\Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node')) then
    MsgBox('DaVinci Resolve Studio eke Workflow Integration files hambune na.' + #13#10 +
           'CopyCat wada karanne Resolve STUDIO eke witharai (free version eke Workflow Integrations na).' + #13#10#13#10 +
           'Install eka continue karanawa.', mbInformation, MB_OK);
end;
