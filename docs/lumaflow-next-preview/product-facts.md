# 本次核对的产品事实

用户指定 V1.0.2 为原型基准。现有功能依据 docs/release-1.0.2.md、README.md、client/unified-shell.mjs 和 DESIGN.md；不将源码支持解释为真实微信收发已验证。

V1.0.2 定时任务支持单次、每天、工作日和自选星期，显示时区与下次执行；任务对象与接待名单分开，保留发送保护。

StaffDeck 参考快照 fcc28c003ef188e6d0a11596d44fdfb3723b275b。借鉴 composition/compiler.py、capabilities/host.py、capabilities/ledger.py、handoff/core.py、channels/service_outbox.py。许可证 AGPL-3.0。本次只做功能设计，不拷贝第三方实现源码。

Chatwoot API Channel / AgentBot 为规划中的可选集成，本次不连接服务。微信桌面、iLink Bot、企业微信分别评估能力，不承诺已有普通微信全历史、全部客户或群消息可直接接入。

原型中的客户、任务、数据、状态和资料为合成演示。实际部署版本、连接、身份和回执需后续核验。
