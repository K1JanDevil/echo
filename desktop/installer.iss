[Setup]
AppId=EchoSpeakingDesktop
AppName=Echo
AppVersion={#MyVersion}
AppPublisher=Echo
VersionInfoVersion={#MyVersion}.0
DefaultDirName={localappdata}\Programs\EchoSpeaking
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern
SetupIconFile=build\Echo.ico
UninstallDisplayIcon={app}\Echo.exe
OutputDir=dist
OutputBaseFilename=Echo-Setup-{#MyVersion}-x64
Compression=lzma2
SolidCompression=yes
AppMutex=Local\EchoSpeakingInstalled
CloseApplications=no
ChangesAssociations=no

[Languages]
Name: "zhcn"; MessagesFile: "build\ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: checkedonce

[Files]
Source: "build\app\Echo.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "build\app\Microsoft.Web.WebView2.Core.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "build\app\Microsoft.Web.WebView2.WinForms.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "build\app\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "build\app\LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "build\app\NOTICE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "build\node.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "build\node-LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "host.mjs"; DestDir: "{app}\desktop"; Flags: ignoreversion
Source: "maintenance.mjs"; DestDir: "{app}\desktop"; Flags: ignoreversion
Source: "migrate.mjs"; DestDir: "{app}\desktop"; Flags: ignoreversion
Source: "updates.mjs"; DestDir: "{app}\desktop"; Flags: ignoreversion
Source: "release.pub"; DestDir: "{app}\desktop"; Flags: ignoreversion
Source: "build\version.txt"; DestDir: "{app}\desktop"; Flags: ignoreversion
Source: "bridge.js"; DestDir: "{app}\desktop"; Flags: ignoreversion
Source: "..\server.mjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\directory.mjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\login-guard.mjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\push.mjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\index.html"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\css\style.css"; DestDir: "{app}\css"; Flags: ignoreversion
Source: "..\sw.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\manifest.webmanifest"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\icons\icon-192.png"; DestDir: "{app}\icons"; Flags: ignoreversion
Source: "..\icons\icon-512.png"; DestDir: "{app}\icons"; Flags: ignoreversion
Source: "..\icons\icon-maskable-512.png"; DestDir: "{app}\icons"; Flags: ignoreversion
Source: "..\icons\apple-touch-icon.png"; DestDir: "{app}\icons"; Flags: ignoreversion
#include "build\scripts.iss"

[Icons]
Name: "{userprograms}\Echo"; Filename: "{app}\Echo.exe"; WorkingDir: "{app}"
Name: "{userdesktop}\Echo"; Filename: "{app}\Echo.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Echo.exe"; Description: "{cm:LaunchProgram,Echo}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Echo.exe"; Flags: nowait skipifnotsilent; Check: IsAppUpdate

[Code]
const
  EdgeKey = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';

function IsAppUpdate(): Boolean;
begin
  Result := ExpandConstant('{param:ECHOUPDATE|0}') = '1';
end;

function InitializeSetup(): Boolean;
var
  Version: String;
  ErrorCode: Integer;
begin
  Result := (RegQueryStringValue(HKLM32, EdgeKey, 'pv', Version) or
    RegQueryStringValue(HKCU, EdgeKey, 'pv', Version)) and (Version <> '') and (Version <> '0.0.0.0');
  if not Result then
    if SuppressibleMsgBox('Echo 需要 Microsoft Edge WebView2 运行时。是否打开微软下载页？安装运行时后请重新运行本安装包。', mbConfirmation, MB_YESNO, IDNO) = IDYES then
      ShellExec('open', 'https://developer.microsoft.com/microsoft-edge/webview2/', '', '', SW_SHOW, ewNoWait, ErrorCode);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Command: String;
begin
  if Step = usPostUninstall then
    if RegQueryStringValue(HKCU, RunKey, 'EchoSpeakingDesktop', Command) then
      if CompareText(Command, ExpandConstant('"{app}\Echo.exe" --tray')) = 0 then
        RegDeleteValue(HKCU, RunKey, 'EchoSpeakingDesktop');
end;
