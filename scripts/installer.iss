; Builds only from the audited ZIP extracted into a new staging directory.
; The installer and uninstaller own the program files, never the user data.
[Setup]
AppId=io.github.zergling900.adatom
AppName=Adatom
AppVersion={#ReleaseVersion}
VersionInfoVersion={#ReleaseVersion}.0
DefaultDirName={localappdata}\Programs\Adatom
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=no
RestartApplications=no
UninstallDisplayIcon={app}\Adatom.exe
SetupIconFile=icon.ico
OutputDir=.
OutputBaseFilename={#ReleaseName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "Adatom\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Adatom\Adatom"; Filename: "{app}\Adatom.exe"; WorkingDir: "{app}"
Name: "{userprograms}\Adatom\Adatom Guide"; Filename: "{app}\开始使用.html"

[Run]
Filename: "{app}\Adatom.exe"; Description: "Start Adatom"; Flags: nowait postinstall skipifsilent unchecked runascurrentuser
