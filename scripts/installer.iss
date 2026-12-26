#define AppExe "TimelineDeck.exe"
#define AppName "TimelineDeck"
#define Bundle "..\out\TimelineDeck-win32-" + Arch

[Setup]
AppId={{705AEC2A-2553-42B3-90BC-E4A5933A7FB1}
AppName={#AppName}
AppVersion={#Version}
VersionInfoVersion={#WindowsVersion}
VersionInfoTextVersion={#Version}
VersionInfoProductTextVersion={#Version}
AppPublisher=htanaka1234
AppPublisherURL=https://github.com/htanaka1234/TimelineDeck
DefaultDirName={localappdata}\Programs\TimelineDeck
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=no
DisableWelcomePage=no
UninstallDisplayIcon={app}\{#AppExe}
SetupIconFile=..\dist\app.ico
OutputDir=..\out
OutputBaseFilename=TimelineDeck-Setup-{#Version}-{#Arch}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
#if Arch == "arm64"
ArchitecturesAllowed=arm64
#else
ArchitecturesAllowed=x64compatible
#endif

[Languages]
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
japanese.Configure=保存先と設定ファイルを確認しています…
english.Configure=Configuring storage and restoring settings…

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
Type: files; Name: "{userprograms}\My TweetDeck.lnk"; Check: UpgradingPreviousApp
Type: files; Name: "{userdesktop}\My TweetDeck.lnk"; Check: UpgradingPreviousApp
Type: files; Name: "{app}\MyTweetDeck.exe"; Check: UpgradingPreviousApp

[Files]
Source: "{#Bundle}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"; AppUserModelID: "htanaka1234.TimelineDeck"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon; AppUserModelID: "htanaka1234.TimelineDeck"

[Run]
Filename: "{app}\{#AppExe}"; Parameters: "--setup-storage"; StatusMsg: "{cm:Configure}"; Flags: waituntilterminated skipifsilent
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#AppExe}"; Flags: nowait; Check: IsAppUpdate

[Code]
#include "update.iss"

function UpgradingPreviousApp: Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\MyTweetDeck.exe')) and
            FileExists(ExpandConstant('{app}\unins000.exe'));
end;
