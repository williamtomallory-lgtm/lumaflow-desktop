# LumaFlow V0.6 客户演示安装包

产物是一个 Windows 10/11 x64 的 EXE，安装器不依赖联网下载。默认按用户安装，无需管理员权限。

演示版以已发布的 V0.6 运行包为输入，校验每个输入文件；使用独立端口 18765 / 31435 和独立数据目录。工作版本的代码、端口与数据不变。安装程序、桌面快捷方式、开始菜单、卸载项均使用演示版名称。

## 业务资料和隐私

只复制 `data/files` 和 `data/imports` 内的业务原件、网站产品快照及产品图片。四个知识文档和三个 Excel 原件以 SHA-256 校验。知识库索引沿用这些原件的实际提取结果。

新建本地数据状态，清空真实聊天、会话记忆、录屏、任务、联系人范围、个人资料、个人 API Key 和浏览器登录状态。不复制网关数据库或加密密钥。每台客户电脑首次启动时生成自己的本地令牌和模型服务配置。

首次启动把内置 `seed-data` 初始化到安装目录 `data`；后续启动、覆盖安装不替换已有状态。卸载保留用户生成的 `data` 和 `logs`。需要彻底删除时，用户自行备份后处理这些文件夹。

## 构建

先准备 `releases/v0.6.0` 的已发布运行 ZIP 与清单，以及忽略目录 `.local-data/installer-tools` 下的 Inno Setup、Python Windows embeddable ZIP 和依赖 wheel。构建工具不会自动读取或上传任何密钥。

使用 [Inno Setup](https://jrsoftware.org/isdl.php) 构建安装向导；内置 [Python Windows embeddable runtime](https://www.python.org/downloads/windows/) 负责 Office/PDF 文档提取，避免依赖开发机的 Anaconda 路径。原始第三方版权说明、Python 许可和 wheel 许可证随运行文件保留。

```powershell
python scripts/build-demo-installer.py
python verification/verify-demo-package.py
```

第二个命令是本机交付验收脚本，不作为客户安装依赖。验收应覆盖真实 EXE 安装、中文路径、安装文件哈希、独立后台服务、三个 Excel 提取、实际桌面 UI、本机新数据保存、重装保留和卸载保留。验收使用合成对话，不启动微信托管、不发送微信消息。

产物位于 `releases/customer-demo-v0.6.0`。安装 EXE 未做代码签名；对外分发前应保留其 SHA-256 校验记录。
