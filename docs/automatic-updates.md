# LumaFlow 自动更新

V1.0 提供一个只针对私有仓库稳定 Release 的 GitHub Actions 更新流程。远程电脑运行 GitHub 的 Windows self-hosted runner；发布一个非草稿、非预发布的版本后，工作流只取同一 tag 的程序更新包和 `package-report.json`，先完成逐文件 SHA-256 校验，再调用远程电脑上已审查的更新脚本。runner 注册并通过验收后，再把仓库变量 `LUMAFLOW_UPDATER_ENABLED` 设为 `true`；未注册时工作流会跳过，不会留下排队的远程任务。

自动更新只替换程序文件。用户的 `data`、本机访问令牌、网关目录、Laya 模型和 Laya Python/CUDA 环境不会从 GitHub 下载，也不会被程序包覆盖。更新前会备份 `data` 与将要替换的程序文件；服务健康检查未通过时，更新脚本会恢复程序文件并退出。更新不会强制结束 LumaFlow：如果窗口无法正常关闭（包括托管或未保存确认），脚本会取消本次更新。更新完成后只重启本地服务，托管保持停止，需要在界面中再次启动。

## 远程电脑一次性配置

在远程电脑以运行 LumaFlow 的同一 Windows 用户注册 GitHub repository-level runner，标签包含 `lumaflow-updater`。仓库中的 `scripts/release-update/setup-runner.ps1` 提供一次性配置脚本：它先校验官方 runner 压缩包 SHA-256，再交互读取短期注册凭证，并创建用户登录时启动的任务。脚本不含凭证，也不会把凭证写入仓库。建议使用用户登录启动或任务计划程序，而不是 Session 0 服务，这样更新可以观察到窗口关闭确认。runner 不保存个人访问令牌；GitHub Actions 为每次运行临时注入 `GITHUB_TOKEN`，权限仅为 `contents: read`。

创建一个只在远程电脑上存在的 JSON 文件，并把仓库变量 `LUMAFLOW_UPDATE_CONFIG` 设置为其完整路径：

```json
{
  "root": "D:/LumaFlow-Desktop-v0.6",
  "python_exe": "D:/LumaFlow/.local-runtime/octop/venv/Scripts/python.exe",
  "token_file": "D:/LumaFlow-Desktop-v0.6/data/local-token.txt",
  "health_url": "http://127.0.0.1:18745/local/health",
  "max_wait_seconds": 900,
  "backup_root": "D:/LumaFlow-Desktop-v0.6/.local-data/auto-update/backups",
  "heartbeat": "D:/LumaFlow-Desktop-v0.6/data/client/update-state.json"
}
```

`root` 必须是远程 LumaFlow 安装目录，`python_exe` 必须是远程 utility Python（安装了 `psutil`），`token_file` 必须位于该目录的 `data` 目录中。不要把这个文件、令牌或 GitHub runner 注册信息提交到仓库。

## 发布与验证

把程序包、`package-report.json`、模型和分片运行环境上传到同一个稳定 Release 后，点击“Publish release”。`release: published` 会触发更新；草稿和预发布不会触发。工作流固定 checkout 发布 tag，并再次用 GitHub API 核对同一 tag，不能通过分支或任意 ref 执行更新。

也可以在 Actions 页面手动运行 `LumaFlow remote update`，输入已发布的 `v1.0.0` 等 tag。勾选“只下载并验证程序包”只做下载、版本、压缩包路径和逐文件哈希检查，不会关闭窗口或修改远程电脑；确认无误后再运行不勾选的任务。

自动更新不上传日志、聊天内容或本机配置。失败时检查 Actions 日志和远程安装目录 `.local-data/auto-update/backups`，不要删除备份目录，直到下一次更新验收完成。

程序增量包可用 `python scripts/package-v1.py --only program --base-version 1.0.0` 生成。它只含相对指定版本有变化的文件，附基础版本与旧文件校验值；更新器不在其他基础版本上尝试安装。省略 `--base-version` 生成完整程序包。发布前完成测试、提交源码并推送对应标签，再运行 `node scripts/publish-release.mjs --publish` 校验、上传并发布。
