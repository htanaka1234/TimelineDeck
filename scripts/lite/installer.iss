#define AppName "TimelineDeck Air"
#define AppId "htanaka1234.TimelineDeck.Air"
#define Version GetStringFileInfo(Bundle + "\Air.exe", "ProductVersion")
#define ReleaseVersion Copy(Version, 1, Pos("+", Version + "+") - 1)

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#ReleaseVersion}
VersionInfoVersion={#GetFileVersion(Bundle + "\Air.exe")}
VersionInfoTextVersion={#ReleaseVersion}
VersionInfoProductTextVersion={#ReleaseVersion}
AppPublisher=htanaka1234
AppPublisherURL=https://github.com/htanaka1234/TimelineDeck
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=no
DisableWelcomePage=no
UninstallDisplayIcon={app}\dist\app.ico
SetupIconFile={#Bundle}\dist\app.ico
OutputDir=..\..\out
OutputBaseFilename=TimelineDeck-Air-Setup-{#ReleaseVersion}-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
ArchitecturesAllowed=x64compatible

[Languages]
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
japanese.WelcomeLabel2=TimelineDeck Air をインストールします。%n%n起動には Windows App Runtime 1.8（x64）と Microsoft Edge WebView2 Evergreen Runtime が必要です。入っていない場合は起動時に案内が表示されます。%n%nTimelineDeck の Electron 版とは別のフォルダーにインストールしてください。
english.WelcomeLabel2=Setup will install TimelineDeck Air.%n%nAir requires Windows App Runtime 1.8 (x64) and Microsoft Edge WebView2 Evergreen Runtime. If either is missing, Windows will guide you when you launch Air.%n%nIf you also use the Electron edition of TimelineDeck, install Air in a separate folder.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#Bundle}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\{#AppName}"; Filename: "{app}\Air.exe"; IconFilename: "{app}\dist\app.ico"; AppUserModelID: "{#AppId}"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\Air.exe"; IconFilename: "{app}\dist\app.ico"; Tasks: desktopicon; AppUserModelID: "{#AppId}"

[Run]
Filename: "{app}\Air.exe"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Air.exe"; Flags: nowait; Check: IsAppUpdate

[Code]
#include "..\update.iss"
