#ifndef PayloadDir
  #error PayloadDir must point to the audited demo payload
#endif
#ifndef OutputDir
  #error OutputDir must point to the delivery directory
#endif

[Setup]
AppId={{59EB038D-6672-41C4-A995-BE210306F49D}
AppName=LumaFlow 客户演示版
AppVersion=0.6.0
AppVerName=LumaFlow 客户演示版 V0.6
AppPublisher=LumaFlow
VersionInfoVersion=0.6.0.0
VersionInfoProductName=LumaFlow 客户演示版
VersionInfoDescription=LumaFlow V0.6 客户演示安装程序
DefaultDirName={localappdata}\Programs\LumaFlow-Demo-v0.6
DefaultGroupName=LumaFlow 客户演示版
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern light
WizardSizePercent=115
SetupIconFile={#PayloadDir}\branding\logo.ico
UninstallDisplayIcon={app}\branding\logo.ico
OutputDir={#OutputDir}
OutputBaseFilename=LumaFlow-V0.6-Customer-Demo-Setup
Compression=lzma2/fast
SolidCompression=yes
LZMAUseSeparateProcess=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
UsePreviousTasks=yes
CloseApplications=no
RestartApplications=no
Uninstallable=yes
InfoBeforeFile={#PayloadDir}\安装前请读.txt

[Languages]
Name: "chinesesimp"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\LumaFlow 客户演示版 V0.6"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Start-Demo.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\branding\logo.ico"
Name: "{group}\演示指南"; Filename: "{app}\演示指南.html"
Name: "{group}\卸载 LumaFlow 客户演示版"; Filename: "{uninstallexe}"
Name: "{autodesktop}\LumaFlow 客户演示版 V0.6"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Start-Demo.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\branding\logo.ico"; Tasks: desktopicon

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Start-Demo.vbs"""; Description: "打开 LumaFlow 客户演示版"; Flags: nowait postinstall skipifsilent
Filename: "{app}\演示指南.html"; Description: "查看演示指南"; Flags: shellexec nowait postinstall skipifsilent unchecked

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\Stop-Demo.ps1"""; Flags: runhidden waituntilterminated; RunOnceId: StopLumaFlowDemo

[Code]
procedure InitializeWizard;
begin
  WizardForm.Color := $00F8F9F7;
  WizardForm.WelcomeLabel1.Caption := '欢迎使用 LumaFlow 客户演示版';
  WizardForm.WelcomeLabel2.Caption := '把对话与工作，放在一起。' + #13#10 + #13#10 +
    '安装包已包含桌面程序、运行环境、产品资料及三个 Excel 原件。' + #13#10 + #13#10 +
    '不包含个人 API 密钥、登录信息、真实聊天记录或录屏。' + #13#10 +
    '安装不会更改现有 LumaFlow 工作版本。';
  WizardForm.FinishedLabel.Caption := 'LumaFlow 客户演示版已安装。' + #13#10 + #13#10 +
    '首次打开会准备独立的模型服务。可以先浏览知识库；AI 回复需联网，可在“模型与 API”配置自己的渠道。' + #13#10 + #13#10 +
    '接待默认需要人工确认。连接微信前，请先设置接待范围。';
end;
