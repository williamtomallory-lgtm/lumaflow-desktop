# LumaFlow V1.65

## 项目入口

| 组件 | 位置 |
| --- | --- |
| Windows 桌面端、微信接待与侧窗 | 本仓库根目录 |
| 网页端和本地模型工具 | [apps/sales-hub](apps/sales-hub) |
| LumaFlow 核心和 CowAgent 后端 | [网页端的核心目录](apps/sales-hub/vendor/lumaflow-core) |
| 天昭商品、图片、检索库及采集 Release | [lumaflow-sales-hub 数据库](https://github.com/williamtomallory-lgtm/lumaflow-sales-hub) |


公开版已停用微信本地历史数据库读取。聊天整理支持接待记录和用户主动导入的资料。

Windows 桌面工作空间：在同一个窗口管理消息、回复草稿、平台规则、Agent、操作示教、知识库和云端模型 API。

V1.4 增加面向灯饰销售的效果图、风格、灯体和灯罩材质及预算引导，支持选项比较与快速推荐。

V1.1 接入 Our Free Model，增加经文字与视觉验证的 Nemotron 免费备用连接。模型设置支持逐个测试连接，并单独显示限流与故障状态。

V1.0.2 改善定时发送：搜索多选好友与群聊，按每天、工作日或自选星期重复，并显示发送时区与下一次执行时间。见 [V1.0.2 更新说明](docs/release-1.0.2.md)。

V1.0 增加项目内置 Laya、微信输入定位修复、聊天生成状态、消息选择删除、当前可见历史同步、重复记录清理、自定义 API 自动选择池及远程更新组件。见 [V1.0 升级说明](docs/v1-release.md)。

V0.9 按 Impeccable 与 Huashu Design 的界面评审规则精修 UI 和交互，集中顶部工作工具、统一文字与表单、改善接待标签动效与键盘操作。见 [V0.9 升级说明](docs/v09-release.md)。

## V0.8 以来的功能

- 默认屏蔽微信团队、文件传输助手、腾讯新闻、微信支付、服务通知和订阅号消息，支持编辑与补齐默认项。
- 12 种可编辑口吻预设；接待身份、原文检索和收款截图继续使用当前 Agent 的配置。
- 底部实时日志与可放大的日志屏，支持搜索、异常筛选、暂停和跟随；运行日志独立存储，避免频繁重写知识库。
- 微信可移到离屏区域，记录原位置并从主窗口或托盘恢复；正常退出时在停止接待后恢复微信。LumaFlow 可另外收起到托盘。
- 会话按已确认身份自动去重；同名有歧义时提示疑似重复，可选择合并并保留全部记录、分类和发送回执。
- 详细使用与验收见 [V0.8 升级说明](docs/v08-release.md)。

- 聊天与工作台合并，切换页面保留草稿、未保存表单和正在进行的示教录制。
- 账户与系统设置统一为“设置”；保留版本更新，移除原协议和政策页面。
- 免费云端模型池与自定义 API 在窗口内配置；自定义连接可加入自动选择池，异常时切换备用；网关内部的模型与额度回退仍由网关处理。
- 知识库独立管理，支持上传、检索、预览、原件导出与索引维护。
- 录屏示教支持保存、播放、云端画面分析及人工核对后启用。
- 接待记录按平台、接待账号和可识别的私聊/群聊归类，保留发言人、提及和草稿/发送回执区别；无法确认的历史记录标为待识别，可人工关联客户。
- 聊天整理提供接待记录与导入整理两个来源，支持单条/整段删除、确认期间新消息保护、完整日期和更早记录加载。
- 启动托管后可收起 LumaFlow 到托盘，点击返回并保留草稿。关闭窗口收起到托盘需手动开启；录屏期间暂不可收起。
- 微信窗口状态每 8 秒检测，与托管启停分别显示。微信需保持打开且可读取、电脑保持唤醒；窗口检测不等同于验证微信服务器在线。
- 消息首页保留简洁主对话，侧栏提供搜索、主对话与可新建的其他对话。其他对话支持实际云端回复、本地改名、编辑与删除，消息与草稿保存在本机。微信接待回复引用其对应来信，可点击回看。

## 源码构建

此仓库发布本地服务、界面组件、品牌资源及构建补丁。它是开发者源码包，不包含第三方桌面程序、FreeLLMAPI 安装包或用户业务资料。

前置条件：Windows、Node.js 24、Python 3，以及本机已安装的原桌面程序 1.0.45。构建会验证原始 `app.asar` 的 SHA-256，版本不匹配时停止，不修改原安装。

```powershell
npm ci
# Windows 图标与文件属性使用 Electron 官方 rcedit 2.0.0。
New-Item -ItemType Directory -Force tools | Out-Null
Invoke-WebRequest 'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe' -OutFile tools/rcedit-x64.exe
# 可选：原程序不在默认安装目录时设置
$env:YIJIAN_ORIGINAL_DIR = 'D:\Apps\yijian-electron'
python scripts/extract-native.py
npm run build:local
npm test
```

Chat 自动使用电脑时区，也能按提问查询天气、汇率，计算日期和单位，或处理文本。发送“运行这段 Python”或“执行下面的 JavaScript”并附代码块，即可在本机 WebAssembly 虚拟环境查看真实输出。每次运行相互独立，环境不接入网络或用户文件。源码环境使用 `npm ci` 安装 JavaScript 运行依赖，可运行 `scripts/install-chat-sandbox.ps1` 准备 Python 环境。

Chat 的文档工具使用随桌面版安装的 Python 组件。源码构建可用与桌面 Python 版本一致的解释器安装组件：

```powershell
python -m pip install --target runtime/chat-document-deps -r server/chat-document-requirements.txt
```

构建结果在 `app/`。原安装目录默认取当前用户的 `%LOCALAPPDATA%\Programs\yijian-electron`。原生桥接从本机原程序读取到忽略的 `verification/native-bridge-source/`，不会提交到仓库。

运行完整桌面版本还需要把 FreeLLMAPI Windows 程序放到 `gateway/app/FreeLLMAPI.exe`。可用 `LUMAFLOW_NODE` 指定 Node 路径，然后执行 `启动LumaFlow.ps1`。后端监听 `127.0.0.1:18745`，网关监听 `127.0.0.1:31415`；首次运行自动创建本机数据和访问令牌。

PDF、Office 等资料的文字提取需要本机 PowerShell/Windows 相应功能；微信可见文字使用 Windows OCR 和配置的视觉模型。免费渠道受上游额度和可用性影响，仍可配置自己的 API Key。

## 发布与数据

版本以 `release.mjs` 为准，当前为 **V1.4 / 1.4.0**，标签 `v1.4.0`。设置页可打开此私有仓库的 [Releases](https://github.com/williamtomallory-lgtm/lumaflow-desktop/releases) 手动核对和下载版本；当前不执行自动下载安装。

`data/`、录屏、会话记录、模型 Key、浏览器会话与本机知识资料不进入源码或运行包；配套数据以 AES-256-GCM 加密包放在独立私有数据仓库，并对应相同版本。恢复密钥另行保存在本机。云端推理会把选定的消息、画面及相关知识发送给对应模型服务商。

自动回复仍需在本机确认平台、接待范围及权限后启动。源码测试和合成界面验收不代表已验证真实微信收发。

第三方依赖与本机原程序的权利说明见 [NOTICE.md](NOTICE.md)。

## 设计规范

完整的 Awesome DESIGN.md 参考合集安装在设计工作环境中；项目内的 [DESIGN.md](DESIGN.md) 将 Linear、Notion、Mintlify 的公开界面分析适配为 LumaFlow 的统一规则，所选原文及 MIT 授权保存在 `docs/design-sources/`。统一样式位于 `branding/design-system.css`。这些资料是第三方设计分析，不是厂商官方规范。

构建并启动本机服务后可运行 `npm run verify:ui`，使用隔离的桌面配置检查导航、对比度、弹窗、实际 CSV 导出、合成聊天状态以及空/错误状态。截图与结果保存在忽略的 `verification/`，其中可能显示本机资料，不提交到源码仓库。脚本只在隔离进程注入合成状态，不启动实际消息处理；无知识资料时会跳过原件预览。

本次界面调整的实际验收记录见 [docs/ui-polish-verification.md](docs/ui-polish-verification.md)。

交互与动效规则见 [docs/interaction-spec.md](docs/interaction-spec.md)，主窗口和内嵌 API 使用同一套动效样式。`npm run verify:interactions` 检查快速跳转、确认与取消、未保存编辑、输入校验、重复点击、延迟搜索、滚动保留及减少动效；仅使用合成示教进行临时写入和清理。界面支持 Ctrl+K、Alt+1–9，设置页可选择减少动态效果。

`npm run verify:hosting` 在隔离桌面进程中使用合成接待记录，检查分类、关联客户、删除及失败保留、紧凑布局、托盘收起/恢复和微信状态变化。实际微信执行器保持停止。细节见 [V0.6 验收记录](docs/v0.6-verification.md)。
