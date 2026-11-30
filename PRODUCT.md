# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Windows 桌面包装中的本地 Web 界面。

## Users

已知：用户为 LumaFlow 开发者。本轮设计面向开发者规划接待功能，并让接待操作人员检查消息、草稿、任务与发送状态；具体组织角色为后续待定。

## Product Purpose

LumaFlow 在同一桌面窗口管理消息、回复草稿、平台接待规则、Agent、知识库、示教、任务和模型/API。

## Operating Context

本地 Windows 服务、桌面客户端和微信可见窗口。界面检测到窗口不能视为微信服务器在线；生成草稿和实际发送分别记录。

## Capabilities and Constraints

用户于 2026-11-11 明确指定 V1.0.2 作为功能规划与原型基础，并提供对应截图。当前工作树发布元数据已为 1.0.3，此事实不改变本轮原型基线。

V1.0.2 包含周期定时发送、接待记录、知识库和模型配置。真实连接能力须按环境验证。本轮不部署、不执行真实微信操作。

StaffDeck 的 SOP、权限、调用账本和人工接管是本轮借鉴方向；Chatwoot 为待设计的可选接入，不是已完成集成。

## Brand Commitments

沿用产品名 LumaFlow、现有纸飞机标识、绿白界面和中文操作文案。现有 DESIGN.md 是视觉基准；本轮不重写品牌规范。

## Evidence on Hand

用户 V1.0.2 截图、docs/release-1.0.2.md、release.mjs、README.md、DESIGN.md、client/unified-shell.mjs、branding/logo.svg 和 wordmark.svg。

## Product Principles

- 每个状态都有来源，连接、生成和发送分开呈现。
- 接待范围、工具权限、人工接管和发送确认在执行层形成边界。
- 产品事实、客户记忆和原始消息分别存储并保留引用。
- 原型使用合成内容，不把模拟行为写成实际结果。
