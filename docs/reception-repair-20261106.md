# 微信接待、消息删除与项目内置 Laya

本次修复仅在本机 LumaFlow 项目内应用。

## 粘贴失败原因与修复

真实微信窗口尺寸为 1126×1537 时，旧输入框定位把一条长绿色气泡上沿识别成输入区，算出的输入区上沿为约 1039 px。真实编辑框上沿是 1311 px。旧点击点因此落在消息区与编辑框边界，剪贴板写入成功也无法说明内容已经进入聊天框。

现在先找完整的中性灰编辑器边框和边框内侧的空白边距，排除绿色气泡；使用校正后的输入区进行点击、粘贴和发送结果校验。同一截图的几何结果缓存，不重复扫描。

后台截图使用目标窗口自身的 PrintWindow。按键仍须核对微信为前台窗口；屏幕点击还核对点击位置属于微信，不用标题栏是否露出来代替输入焦点判断。

已在实际“小号”聊天框完成无发送验证：确认输入框为空后，写入专用验证文字，经截图和 Windows OCR 确认，再清空验证文字。没有向联系人发送测试消息。原有文本、附件和发送键路径的合成检查通过。

## 消息处理

- 未读导航优先于当前群聊的持续画面变化，避免其他私聊被当前群聊拖住。
- 微信搜索框无法通过 UI Automation 读取时，仅在本地未读角标与已识别会话行唯一对应、侧栏画面没有变化的情况下使用行定位；打开后仍核对标题。
- 启动后额外检查一次当前会话中未承接的消息。
- 来信和回复各有选择与删除操作；删除后同步排除于会话历史和每日文件，并在重启后保留删除状态。实际发送回执保留为运行审计，不因删除消息而改写为未发送。
- 托管期间识别到的来信自动按 America/Toronto 日期保存到 `data/message-history/YYYY-MM-DD.json`；无需回复的来信也记录。未实际发送的草稿不冒充已发送消息。
- 启动、切换、分析生成、粘贴发送阶段显示真实状态动画；停止或无需处理时结束动画，遵循系统和应用减少动态效果设置。

## Laya 项目内置运行环境

- 官方模型仍为 `convaiinnovations/laya-multilingual`，固定提交 `1720e3e3357cfe1e281542e223f8273b0890ca34`，模型文件约 678 MB。
- `runtime/laya-python` 包含独立 CPython、CUDA 版 PyTorch、Laya 及全部依赖，不再读取全局 Python 包。服务启动时校验实际导入路径属于项目目录。
- CPython 来自 python.org 的官方嵌入包并核对 SHA-256；Laya、模型文件与官方来源校验沿用 `runtime/laya-model/source-manifest.json`。
- 独立 GPU 运行环境约 4.92 GB，另加模型约 0.68 GB。正常启动 LumaFlow 时自动加载；无需手动启动 Python，也不需要 Jev API key。
- 项目内置环境实测 24 次：模型判断中位数约 20 ms，含本地接口约 22 ms。这不包含微信截图、OCR、切换和回复模型耗时。

服务测试 100 项通过，1 项原有可选在线检查跳过。单条删除、取消删除、选择删除、原生时间线及每日文件同步检查通过。当前桌面和服务已重新加载；生产服务确认 Laya 的 `ready`、`bundled_runtime` 为真，使用 CUDA，历史归档无错误。桌面确认已出现选择与删除操作，托管保持未启动。

验证记录：`verification/laya-report.json`、`verification/wechat-composer-readonly-report.json`、`verification/reception-messages-report.json`、`verification/reception-generation-report.json`、`verification/reception-production-report.json`。修改前备份位于 `.local-data/reception-repair-backup-20261106-161104`。
