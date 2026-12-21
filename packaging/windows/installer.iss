; Установщик Windows для BlockCode AI 2.0 (Inno Setup 6). Собирается в CI после PyInstaller.
#ifndef AppVersion
  #define AppVersion "2.0.0-rc.1"
#endif

[Setup]
AppId={{6B1C9C61-6C4E-4E7B-9C1B-B10C0DE20000}
AppName=BlockCode AI
AppVersion={#AppVersion}
AppPublisher=Sukharev Engineering Lab
AppCopyright=© Александр Сухарев, Sukharev Engineering Lab
VersionInfoCompany=Sukharev Engineering Lab
VersionInfoProductName=BlockCode AI
VersionInfoDescription=Установщик BlockCode AI
VersionInfoTextVersion={#AppVersion}
VersionInfoProductTextVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\BlockCode AI
DefaultGroupName=BlockCode AI
PrivilegesRequired=lowest
OutputDir=..\..\dist
OutputBaseFilename=BlockCode-AI-{#AppVersion}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible
UninstallDisplayIcon={app}\BlockCode-AI.exe
; Обновление поверх: тот же AppId, прежний каталог установки; запущенная программа закрывается (Restart Manager)
UsePreviousAppDir=yes
CloseApplications=yes
; Данные пользователя (%USERPROFILE%\.blockcode или BLOCKCODE_DATA_DIR) находятся вне {app}: ни обновление,
; ни удаление их не затрагивают (docs/DEPLOYMENT_GUIDE.md §10). Удаляются только файлы программы и ярлыки.
; Подпись кода не выполняется: установщик и exe не подписаны (docs/DEPLOYMENT_GUIDE.md §10).

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
; Весь каталог PyInstaller, включая THIRD_PARTY_NOTICES.md
Source: "..\..\dist\BlockCode-AI\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\BlockCode AI"; Filename: "{app}\BlockCode-AI.exe"
; THIRD_PARTY_NOTICES.md кладёт в dist/BlockCode-AI/ скрипт packaging/build.py
Name: "{group}\Сведения о стороннем ПО"; Filename: "{app}\THIRD_PARTY_NOTICES.md"
Name: "{userdesktop}\BlockCode AI"; Filename: "{app}\BlockCode-AI.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Создать ярлык на рабочем столе"; Flags: unchecked

[Run]
Filename: "{app}\BlockCode-AI.exe"; Description: "Запустить BlockCode AI"; Flags: nowait postinstall skipifsilent
