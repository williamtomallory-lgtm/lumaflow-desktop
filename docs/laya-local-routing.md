# Laya 本地微信聊天选择

安装日期：2026-11-06。本次仅更新本机 LumaFlow，未部署到远程电脑。

## 官方来源与体积

- 作者仓库：https://github.com/NandhaKishorM/laya
- 官方 Python 包：`laya==0.4.27`，Apache-2.0。
- 中文模型：`convaiinnovations/laya-multilingual`，约 3.22 亿参数。
- 固定模型提交：`1720e3e3357cfe1e281542e223f8273b0890ca34`。
- 权重 643,835,514 字节；安装的模型、词表、配置及说明合计 678,211,120 字节。
- 下载来源和逐文件 SHA-256 保存在 `runtime/laya-model/source-manifest.json`。权重及词表下载时与官方 Hub 的 SHA-256 核对；官方发布 wheel 另行核对固定 SHA-256。

模型位于 `runtime/laya-model`。独立 Python 3.11.9、PyTorch 2.10.0+cu128、Laya 及全部依赖位于 `runtime/laya-python`，约 4.92 GB；加上模型约 5.60 GB。运行时使用隔离路径，不加载全局 Python 包。安装来源和校验记录位于 `runtime/laya-python/runtime-source.json`，模型来源单独记录。旧的 `runtime/laya` 环境不再使用。

## 使用方式

LumaFlow 服务启动后，在后台加载一次模型并预热。模型常驻独立进程，后续请求通过本机管道传递；判断阶段强制 Hugging Face/Transformers 离线，不上传微信截图或聊天文本给 Laya 云服务。Laya 本地调用无 API 费用。

1. 沿用本地未读数字角标检测与 Windows OCR，提取聊天名称、预览、行位置。
2. 只接受角标与 OCR 行唯一对应、名称完整、类型已有确认记录的会话；类型来自已确认配置或原有会话识别记录。名称截断、同名重复、类型冲突、名单外或证据过期时不使用快速路径。
3. 代码核对私聊/群聊、接待名单和群聊开关。群聊仍要求明确的“有人@我”提示或与本账号昵称精确匹配的 @ 文字。普通红点和 @ 其他人不满足条件。
4. Laya 根据预览内容，从最多四个合格候选中选取下一会话。它不能创造联系人、修改会话类型、放宽群聊规则或生成回复。
5. 本地选择结果应用前，再截图核对联系人列表没有变化；沿用现有搜索、标题核对、草稿核对及发送流程。

模型未就绪、忙碌、超时、结果无效、发生输入截断或本地证据不足时，保留原视觉识别流程。不能从普通群预览缺少 @ 就断言整个群没有未处理的 @，因此这类证据不足的情况仍需原视觉步骤。

快速路径节省的是联系人列表的云端视觉识别请求。截图、OCR、搜索快捷键、窗口加载和聊天回复生成仍各有耗时。聊天回复继续使用原来的模型配置，其费用不包含在 Laya 本地免费判断中。

## 已完成验证

- 服务测试：100 项通过，1 项原有可选在线测试跳过。
- 原有真实 Windows OCR、键盘/剪贴板及窗口遮挡合成检查通过。
- 实际官方权重在 RTX 5060 Laptop GPU 上运行，完成 6 个场景与 24 次本地接口检查；测试没有配置云端模型，也没有联系真实微信收件人。
- 合成场景：私聊、明确 @ 本人、原生“有人@我”提示、普通群、@ 其他人、未知类型。
- 项目独立运行环境的 24 次判断：模型中位数 20.06 ms，P95 23.96 ms；含本地 HTTP 和规则核对的中位数 22.44 ms，P95 29.83 ms。
- 本次预热约 8 秒；本机显存已分配约 1.32 GB，预留约 1.59 GB。

这些是合成数据下的本地判断时间，不代表真实微信从发现未读到打开聊天的完整耗时。报告位于 `verification/laya-report.json`。

## 检查和重新安装

使用现有本机访问令牌访问 `GET /local/laya/status`，可查看 `installed`、`ready`、`device`、版本和最近判断耗时。`POST /local/laya/start` 可启动模型；`POST /local/laya/decide` 供本地检查使用，不能执行桌面动作。所有接口要求原有本机访问令牌。

本机重新安装：`powershell -File scripts/install-laya.ps1`。安装脚本需要 Python 作为安装工具，并从官方来源准备项目私有运行环境；日常使用无需全局 Python。独立核对：`node scripts/verify-laya.mjs`、`node scripts/verify-laya-ocr.mjs`。原生桥接补丁：`node scripts/install-laya-navigation.mjs app/resources/native/win32-local`，可重复执行；正常本地构建也会包含这部分更新。微信输入框定位、消息删除及每日记录的验证见 `docs/reception-repair-20261106.md`。

修改前备份位于 `.local-data/laya-backup-20261106-153734`。本次未自动启动微信托管。
