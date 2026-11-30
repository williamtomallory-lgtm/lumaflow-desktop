"""Build portable review artifacts only. Never imports application code or data."""
from pathlib import Path
import json
import re
import shutil

ROOT = Path(__file__).resolve().parent
PREVIOUS = ROOT.parent / 'agent-orchestration-prototype-v102'
for folder in ('design-demos', 'diagrams', 'screenshots'):
    (ROOT / folder).mkdir(exist_ok=True)
for i, variant in enumerate('abc', 1):
    html = (PREVIOUS / 'design-demos' / f'dir-{i}.html').read_text(encoding='utf-8')
    html = html.replace('<body>', f'<body data-preview-variant="{variant}">', 1)
    html = html.replace('</head>', '<link rel="stylesheet" href="../preview-extension.css">\n</head>', 1)
    # A/B use viewport height; C already uses the available parent height.
    html = html.replace('height:100dvh', 'height:calc(100dvh - 34px)').replace('height:100vh', 'height:calc(100vh - 34px)')
    html = html.replace('../plan.html', '../index.html')
    banner = '<div class="next-preview-notice"><span>新版本交互原型 · 全部为演示数据</span><a href="../index.html">逐页功能分支图</a><span class="np-directions"><a href="dir-1.html">A 接待</a> · <a href="dir-2.html">B 流程</a> · <a href="dir-3.html">C 任务</a></span></div>'
    html = html.replace(f'<body data-preview-variant="{variant}">', f'<body data-preview-variant="{variant}">\n{banner}', 1)
    html = html.replace('</body>', '<script src="../preview-extension.js"></script>\n</body>', 1)
    (ROOT / 'design-demos' / f'dir-{i}.html').write_text(html, encoding='utf-8')

# Every branch is a user action, the next UI, and the visible result.
# Kind: current=baseline interaction; planned=new-version proposal; limit=coverage boundary.
maps = []
def add(slug, title, summary, prototype, source, branches, priority=''):
    maps.append(dict(slug=slug,title=title,summary=summary,prototype=prototype,source=source,branches=branches,priority=priority))

add('01-messages','消息与回复','选对话、启动接待、编辑回复；新增人工接管与结果核对。','messages','client/reception-console.mjs、client/message-workspace.mjs、client/side-chats.mjs',[
 ('点击主对话 / 搜索对话','对话列表与当前聊天',[('选中一项','查看该对话消息与处理状态','current'),('没有匹配','显示空结果，修改搜索词','current')]),
 ('点击其他对话 ＋','新建侧对话',[('输入内容并提交','打开独立侧对话，保留主对话','current')]),
 ('点击启动 / 停止','接待状态与微信可用性检查',[('条件通过','开始监听；停止后不再接收新处理','current'),('窗口或模型不可用','显示原因，保持未启动','current')]),
 ('点击模式下拉','回复模式选择',[('选择 Agent 接管等模式','更新当前回复方式','current')]),
 ('点击消息输入与回复','编辑框 / 回复预览',[('确认当前内容','进入本地发送流程，显示处理结果','current'),('失败或结果不明','显示异常，进入人工核对','planned')]),
 ('新增：人工接管 / 交回 Agent','接管确认与当前负责人',[('确认接管','暂停 Agent 的发送资格，保留草稿','planned'),('确认交回','恢复 Agent 处理，重新检查发送条件','planned')],True),
 ('新增：草稿依据 / 处理轨迹','引用来源与本轮处理详情',[('查看引用','打开对应知识或原始片段','planned'),('核对不明结果','只核对已有记录，不自动重发','planned')],True)
], 'P0：人工接管、草稿确认、发送结果核对')

add('02-platform','平台设置','保留接待设置，在这里新增全量同步入口。','platform','client/reception-console.mjs、client/reply-policy-panel.mjs；新增 client/wechat-history-panel.mjs',[
 ('点击接待名单','接待对象设置',[('添加 / 移除 / 保存','更新允许或排除名单','current'),('新增：从同步通讯录选','同名对象按身份分列，确认后加入名单','planned')]),
 ('点击人设与指令','当前 Agent 的接待要求',[('修改并保存','保存接待口径与边界','current')]),
 ('点击回复测试','来信输入与测试结果',[('输入测试来信 → 生成','展示回复草稿或明确失败原因','current')]),
 ('点击运行日志','接待日志查看器',[('刷新 / 查看记录','查看当次接待处理情况','current')]),
 ('点击高级设置','时间、群聊规则等设置',[('修改并保存','保存接待约束','current')]),
 ('新增：数据同步','账号与来源选择页',[('检测账号 → 选择来源','展示可读取、未登录、不可读取状态','planned'),('开始 / 取消 / 重试','进入独立全量同步流程图','planned'),('查看联系人与历史','跳转聊天整理的历史页签','planned')],True),
 ('新增：Chatwoot 桥接','收件箱 / 会话 / 回执映射向导',[('检查配置','显示待配置或检查结果，连接需另行验证','planned')],True)
], 'P0：数据同步；P2：Chatwoot 桥接')

add('03-agents','Agent','维护角色、知识与示教；新增流程及工具权限。','agents','client/workspace.mjs、client/teaching-panel.mjs、client/knowledge-panel.mjs',[
 ('点击 Agent 列表','当前 Agent 详情',[('选择一个 Agent','切换角色、指令与绑定资料','current')]),
 ('点击新建 / 编辑','Agent 表单',[('填写名称与指令 → 保存','校验后更新列表与当前配置','current'),('取消','退出编辑，不保存本次修改','current')]),
 ('点击复制 / 删除','副本表单或删除确认',[('确认复制','创建独立副本','current'),('确认删除 / 取消','删除所选配置或返回','current')]),
 ('点击知识 / 资源','该 Agent 的知识与素材',[('管理绑定资料','进入知识库，查看索引与内容','current')]),
 ('点击示教 / 录制','示教录制与分析面板',[('开始 → 停止 → 分析','生成可审阅的操作参考','current'),('确认可用后保存','保存为该 Agent 的示教参考','current')]),
 ('新增：绑定接待流程','SOP 选择与节点职责',[('选择流程与负责节点','保存角色分工；可去流程页试运行','planned')],True),
 ('新增：工具与发送权限','权限选择与说明',[('仅草稿 / 人工确认 / 受控自动','保存权限；执行时再次检查接管状态','planned')],True)
], 'P1：角色分工、工具白名单与发送权限')

add('04-knowledge','知识库','上传、索引与检索产品资料，引用可以回到原文。','knowledge','client/knowledge-panel.mjs',[
 ('点击 Agent / 资料分组','该范围的知识列表',[('选择一项','查看资料状态、名称与来源','current')]),
 ('点击上传 / 添加资料','本地文件选择与导入',[('支持格式且可读取','建立条目 → 索引 → 显示可检索','current'),('格式错误或读取失败','显示原因，不伪装索引成功','current')]),
 ('点击搜索','关键词输入与检索结果',[('点击匹配结果','展开摘要、原文与来源','current'),('没有匹配','显示空结果，可调整查询','current')]),
 ('点击查看 / 下载','资料预览或保存对话框',[('打开原始资料','核对型号、参数与图片','current'),('取消保存','返回列表','current')]),
 ('点击重建索引 / 删除','索引操作或删除确认',[('确认重建','显示执行中、成功或失败','current'),('确认删除','移除知识条目；取消则保留','current')]),
 ('新增：引用片段','出处、段落与原图入口',[('查看来源','从回复草稿回到具体依据','planned')],True),
 ('新增：资料与客户记忆分开','产品事实 / 客户记忆入口',[('管理客户记忆','转到聊天整理；确认、失效均保留来源','planned')],True)
], 'P1：可追溯引用；P2：客户记忆管理')

add('05-tasks','任务','单次和周期定时任务保留；新增明确身份选人及接管队列。','tasks','client/task-composer.mjs、client/workspace.mjs',[
 ('点击新建任务','任务编辑弹窗',[('填写名称、对象与内容','预览将发送的内容与对象','current'),('单次 / 每天 / 工作日 / 自选星期','显示时区与下次执行时间','current'),('确认保存','加入计划列表，等待到时检查','current')]),
 ('点击已有任务','任务详情与执行记录',[('查看计划与结果','查看对象、内容、下次执行及历史','current'),('暂停 / 恢复','改变计划是否继续调度','current'),('删除 → 确认 / 取消','删除计划或返回列表','current')]),
 ('任务到期','账号、对象与发送条件检查',[('条件通过','执行并记录本地发送结果','current'),('条件不满足','显示失败或待处理，不显示成功','current')]),
 ('新增：从已同步通讯录选择','可搜索的身份列表',[('勾选 → 核对来源账号和身份','带入任务表单；不自动创建或发送','planned')],True),
 ('新增：待确认 / 执行中 / 需处理 / 已完成','处理队列与任务详情',[('接手 / 交回 / 撤销待发','更新负责人或撤销状态，保留原记录','planned'),('结果不明 → 核对','进入人工核查；禁止自动重发','planned')],True)
], 'P0：明确身份与发送结果；P1：协作处理队列')

add('06-organize','聊天整理','接待记录和历史归档分开；新历史页可以按联系人查看。','organize','client/archive-workspace.mjs；新增 client/wechat-history-panel.mjs',[
 ('点击接待记录','当前已有的接待记录列表',[('筛选 / 查看一条记录','展开来信、回复与处理情况','current')]),
 ('点击导入整理','输入或导入聊天内容',[('预览 → 生成整理','显示需求、待核实事项与下一步','current'),('输入为空或读取失败','显示原因，返回修改','current')]),
 ('新增：微信联系人与历史','独立历史归档页签',[('未同步 → 前往同步','打开平台设置的数据同步','planned'),('已同步 → 全部联系人 / 有消息会话','显示来源账号与可搜索的列表','planned')],True),
 ('新增：点选历史联系人','身份标识与消息时间线',[('同名联系人','按来源身份分列，不凭名字合并','planned'),('有历史记录','展示原始时间、方向与消息内容','planned'),('没有历史 / 媒体无原件','明确显示无记录或原件未获取','limit')],True),
 ('新增：加入待建任务对象','任务页的新建表单',[('核对账号、对象、内容、时间','保存明确计划；历史不触发自动回复','planned')],True),
 ('新增：客户记忆','待确认、已确认、已失效列表',[('查看来源 → 确认','保留出处后用于后续接待','planned'),('标记失效 / 删除','停止后续使用，原始消息保留','planned')],True)
], 'P0：独立联系人与历史；P2：有来源的客户记忆')

add('07-reports','运行数据','刷新和导出接待统计；历史同步量单独展示。','analytics','client/reports-panel.mjs',[
 ('点击刷新','读取当前运行统计',[('成功','更新接待、生成、发送与失败数据','current'),('读取失败','显示错误与可重试状态','current')]),
 ('点击导出运行数据','本机保存对话框',[('确认保存','保存当前统计文件并反馈结果','current'),('取消 / 保存失败','返回或提示原因','current')]),
 ('查看模型与发送统计','当前已有统计区',[('按展示项核对','生成次数与发送结果分别显示','current')]),
 ('新增：历史同步统计','账号 / 读取范围 / 导入结果',[('查看本次与累计数量','单列联系人、会话、历史消息；不计入新接待','planned')],True),
 ('新增：点击一次运行','步骤、用量、工具与结果详情',[('查看调用记录','关联草稿、人工确认和发送记录','planned'),('异常 → 查看对应任务','跳到人工核对入口','planned')],True)
], 'P1：逐次运行追踪与工具调用账本')

add('08-models','模型与 API','保留自动选择池、自定义连接及连接测试。','models','client/workspace.mjs（模型与 API 页面）',[
 ('点击自动选择池 / 自定义 API','连接模式页签',[('刷新状态 → 保存选择','更新当前模式和选中的连接','current')]),
 ('点击连接检测 / 文字测试 / 视觉回复测试','对应测试结果区',[('连接可用','显示该项检查结果与响应','current'),('密钥、网络或模型不匹配','显示具体失败；不视为整体接待成功','current')]),
 ('点击编辑优先连接 / ＋添加连接','地址、密钥与模型表单',[('测试此连接','验证当前填写的连接','current'),('保存并使用此连接','校验后保存并选用','current'),('放弃修改','返回原配置','current')]),
 ('点击编辑 / 删除连接','连接编辑或删除确认',[('确认修改 / 删除','更新连接列表；取消则保留','current')]),
 ('点击添加免费模型池','模型池配置',[('保存配置','加入可选择的连接池；可用性另行检测','current')]),
 ('新增：按任务指定模型与上限','用途与调用限额设置',[('选择分流 / 草稿 / 整理用途','保存对应模型与单次调用上限','planned')],True)
], 'P1：按用途分配模型与调用上限')

add('09-settings','设置与工作工具','外观、模型入口、更新检查和本机工具继续保留。','settings','client/workspace.mjs、client/background-panel.mjs、client/wechat-window-panel.mjs、client/runtime-log-panel.mjs',[
 ('点击管理模型与 API','模型配置页面',[('继续编辑或测试','进入模型与 API 的具体分支','current')]),
 ('点击检查更新 / 查看发布版本','更新检查结果或发布页面',[('有更新 / 已最新 / 检查失败','展示结果；查看发布页不等于已安装','current')]),
 ('点击外观设置 / 背景设置','显示与背景面板',[('修改显示选项','预览并保存外观偏好','current')]),
 ('点击顶部工作工具','工具菜单',[('运行日志','打开日志查看器','current'),('微信识别 / 窗口控制','查看识别、定位与窗口状态','current'),('后台运行','查看或调整后台相关状态','current')]),
 ('点击快捷跳转 / 对话记录','页面搜索或记录入口',[('选择一个结果','打开对应页面或记录','current')]),
 ('新增：数据备份与恢复','备份范围与恢复预览',[('选择归档 / 配置 → 确认','未来加入独立备份；当前尚未实现','planned')],True)
], 'P2：备份与恢复；当前不触发软件更新')

add('10-flow','新增页：流程编排','把新消息到人工确认的步骤做成可试运行的流程。','flow','规划参考：StaffDeck composition/compiler.py、capabilities/host.py、handoff/core.py',[
 ('新增：流程列表 / 新建','流程名称与节点画布',[('选择已有流程 / 新建','打开可编辑的节点与执行顺序','planned')],True),
 ('新增：点击一个节点','节点职责与配置面板',[('选择 Agent、知识、工具','限定当前节点可以使用的资源','planned'),('选择仅草稿或人工确认','保存该节点执行条件','planned')],True),
 ('新增：试运行','输入演示来信，显示逐步结果',[('身份 → 范围 → 意图 → 检索 → 草稿','每一步展示输入依据与处理结果','planned'),('走到人工确认节点','暂停并打开回复草稿，等待确认','planned'),('停止 / 重置','终止本次模拟，保留演示轨迹','planned')],True),
 ('新增：人工确认后的分支','执行前再次检查',[('权限允许且未接管','执行一次并记录本地结果','planned'),('人工已接管 / 权限不足','阻止 Agent 发送，交给人工','planned'),('结果不明','转需处理；禁止自动重复发送','planned')],True)
], 'P1：先固化一条接待 SOP，再开放通用编排')

add('11-full-sync','新增重点：全量联系人与历史同步','检测账号 → 读取条件 → 同步或取消 → 查联系人和消息。','platform','新增 server/wechat-history-service.mjs、server/wechat-history-worker.py、client/wechat-history-panel.mjs',[
 ('进入平台设置 → 数据同步','选择本机数据库或可信导出文件',[('检测本机账号','列出来源账号与当前读取状态','planned'),('未登录 / 不可读取','显示原因；登录对应账号或选择可读来源','planned')],True),
 ('选择账号 → 开始同步','校验来源身份、读取条件与空间',[('检查通过','开始只读副本与联系人、会话、消息归档','planned'),('检查失败 / 空间不足','本次不提交，保留之前成功的归档','planned')],True),
 ('同步进度页','分阶段显示正在处理什么',[('点击取消','回滚本次未完成写入；可重新开始','planned'),('完成全部阶段','显示来源、日期范围、联系人、会话和消息数','planned'),('再次同步','按稳定消息身份合并，重复记录不新增','planned')],True),
 ('点击查看联系人 / 查看历史','聊天整理 → 微信联系人与历史',[('搜昵称 / 备注 / 来源身份','同名对象分开显示；点选后查看消息','planned'),('选择有消息会话','展示消息原文、方向与原始时间','planned'),('选择无消息联系人','显示本机没有该会话历史','limit')],True),
 ('检查完整历史的覆盖范围','覆盖说明与媒体状态',[('早期记录只在手机','先用微信迁移到电脑，再重新同步','limit'),('图片 / 语音等原件缺失','标记未获取，不能宣称媒体已完整同步','limit')],True),
 ('选择联系人用于接待或任务','独立确认目标与权限',[('明确加入允许名单 / 创建任务','才进入后续接待或计划流程','planned'),('只做历史同步','不发消息、不调用模型、不增加新接待次数','planned')],True)
], 'P0：本机全量归档；不承诺手机未迁移内容和缺失媒体')

def quote(text):
    return text.replace('&','&amp;').replace('"','&quot;').replace('<','&lt;').replace('>','&gt;')

for item in maps:
    lines=['flowchart LR', f' root["{quote(item["title"])}<br/>功能点击分支"]:::entry']
    for i, branch in enumerate(item['branches']):
        button, screen, outcomes, *proposal=branch
        planned=bool(proposal and proposal[0])
        stem=f'b{i}'
        cls='planned' if planned else 'current'
        edge='-.->' if planned else '-->'
        lines += [f' root {edge} {stem}["{quote(button)}"]:::{cls}',f' {stem} --> {stem}s["{quote(screen)}"]:::{cls}']
        for j,(action,result,kind) in enumerate(outcomes):
            # Planned endpoints are visibly marked even within existing branches.
            label=('新增：' if kind=='planned' and not planned and not action.startswith('新增') else '')+action
            lines += [f' {stem}s {"-.->" if kind=="planned" else "-->"} {stem}a{j}["{quote(label)}"]:::{kind}',f' {stem}a{j} --> {stem}r{j}["{quote(result)}"]:::{kind}']
    lines += [' classDef entry fill:#286044,color:#fff,stroke:#286044,stroke-width:2px',
              ' classDef current fill:#fff,color:#20372a,stroke:#90ad9b,stroke-width:1.2px',
              ' classDef planned fill:#eaf3ed,color:#20372a,stroke:#527f63,stroke-dasharray:5 4,stroke-width:1.3px',
              ' classDef limit fill:#fff5e4,color:#6c4a1d,stroke:#bb975b,stroke-width:1.2px']
    item['mermaid']='\n'.join(lines)+'\n'
    (ROOT/'diagrams'/f'{item["slug"]}.mmd').write_text(item['mermaid'],encoding='utf-8')

# Compact overview: all nine existing entry points and one proposed new page.
overview = ['flowchart LR',' root["LumaFlow 新版本<br/>逐页点击地图"]:::entry']
for i,item in enumerate(maps[:10]):
    overview += [f' root --> n{i}["{item["title"]}"]:::{"planned" if i==9 else "current"}', f' n{i} --> r{i}["{item["priority"]}"]:::planned']
overview += [' classDef entry fill:#286044,color:#fff,stroke:#286044',' classDef current fill:#fff,color:#20372a,stroke:#90ad9b',' classDef planned fill:#eaf3ed,color:#20372a,stroke:#527f63,stroke-dasharray:5 4']
over=dict(slug='00-overview', title='所有页面总览', summary='九个现有页面、一个新增流程页；进入任一页可看完整按钮分支。',prototype='messages',source='基准：用户指定的 LumaFlow V1.0.2；新增内容均单独标记。',priority='先补齐消息与同步，再加入流程和记忆。',mermaid='\n'.join(overview)+'\n',branches=[])
(ROOT/'diagrams'/'00-overview.mmd').write_text(over['mermaid'],encoding='utf-8')
maps.insert(0,over)
(ROOT/'diagram-data.json').write_text(json.dumps(maps,ensure_ascii=False,indent=2),encoding='utf-8')
(ROOT/'diagram-data.js').write_text('window.LUMAFLOW_MAPS = '+json.dumps(maps,ensure_ascii=False)+';',encoding='utf-8')

md=['# LumaFlow 新版本功能点击分支图','','基准为用户指定的 V1.0.2。实线/白底是现有页面操作，虚线/浅绿是新增规划，浅黄是覆盖限制。以下图用于评审，不意味着已更新当前安装软件。','']
for item in maps:
    md += [f'## {item["title"]}','',item['summary'],'',f'依据：{item["source"]}','',f'![{item["title"]}](diagrams/{item["slug"]}.svg)','',f'```mermaid\n{item["mermaid"]}```','']
(ROOT/'功能分支图.md').write_text('\n'.join(md),encoding='utf-8')
for name in ('brand-spec.md','directions.md','product-facts.md'):
    shutil.copyfile(PREVIOUS/name,ROOT/name)
(ROOT/'direction-approved.md').write_text('三方向交互初稿；A 推荐，B/C 用于比较。用户尚未选择最终视觉方向。本轮只交付文件，不更新或重启安装软件。\n',encoding='utf-8')
(ROOT/'spec.md').write_text('''# 本轮交付范围

用户要求：逐页按钮分支图和新版本交互原型。暂不更新本地软件，也不重启服务。

基准为 V1.0.2 的九个页面，新增流程编排页。三份原型沿用上一轮 A/B/C 已完成的实际布局；本轮补全数据同步、独立历史浏览、异常与取消、身份选人和演示定时任务。

形态来自内容：左侧导航对应既有页面，功能图从按钮逐层展开；同步页把账号、进度、覆盖范围和查看结果放在同一流程中。A 优先接待，B 优先配置流程，C 优先处理任务。

所有联系人、账号、消息、数量、模型输出与发送状态均为合成演示。原型不读取真实微信，不调用本机服务，不访问外网。不会接触数据目录或密钥。

新版本规划不等于已上线；原型不承诺读取手机未迁移记录，也不承诺媒体原件齐全。历史归档与新接待次数分别显示。

图源文件可编辑；SVG 可单独打开与放大。入口 index.html 在本地双击可用，不需要启动任何服务。
''',encoding='utf-8')
print(f'Created 3 interactive drafts and {len(maps)} diagram sources at {ROOT}')
