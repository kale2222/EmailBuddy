# 项目规划与路线图（ROADMAP）

> 本文档是「邮件助手」的活文档（Living Document），用于记录项目从 MVP 到完整 AI Email Agent 的演进规划，并随时收纳开发过程中的突发灵感。

---

## 核心愿景

打造一个**本地优先、隐私可控、多邮箱聚合**的个人 AI 邮件助手：
1. **先解决真实痛点**：整合南科大、深理工、QQ 邮箱及其他企业邮箱，打开就能看到今日/本周真正重要的邮件和学校活动，过滤噪音。
2. **再演进为 Agent 实践项目**：以真实高频的邮件数据流为土壤，逐步落地 Tool-Calling、RAG 检索、长期记忆（Memory）、人机审批（Human-in-the-Loop）和 MCP Server 等 Agent 核心工程能力。

---

## Phase 1：MVP（v0.1 — 多邮箱只读聚合 + AI 简报）

**目标**：跑通端到端闭环，每天打开本地 Web 仪表盘即可高效掌握所有邮箱动态。

### 1.1 基础架构与存储
- [ ] 初始化 `backend/`（Python 3.13 + `uv` + FastAPI）与 `frontend/`（React + TypeScript + Vite + Tailwind）
- [ ] 设计 SQLite 数据表：`accounts`（邮箱账户）、`emails`（邮件原文与元数据）、`email_analyses`（AI 分级/摘要/标签/时间抽取）、`briefings`（每日/每周简报缓存）、`rules`（VIP/屏蔽发件人规则）、`settings`（AI 模型配置与自然语言偏好）
- [ ] 实现敏感凭据（IMAP 授权码、AI API Key）的本地加密存储

### 1.2 邮箱接入与同步（只读）
- [ ] 抽象 `MailProvider` 接口，实现标准 `IMAPProvider`
- [ ] 内置常见邮箱 IMAP 预设（QQ 邮箱、163、高校企业邮 / Coremail / 腾讯企业邮）及自定义 IMAP 配置，支持连接测试
- [ ] 首次同步默认拉取最近 7 天（可设 7 / 14 / 30 天）
- [ ] 增量同步机制：打开页面自动检查同步 + 手动一键刷新 + 后端运行期间定时轮询
- [ ] 妥善处理中文邮件编码（GBK/GB18030/UTF-8）与 HTML 正文清洗

### 1.3 两段式 AI 分流与简报
- [ ] OpenAI 兼容模型客户端（界面可配置 `Base URL` / `API Key` / `Model`，兼容 DeepSeek、通义千问、OpenAI、Gemini、本地 Ollama）
- [ ] 规则层：VIP 发件人自动标为高重要度、屏蔽发件人直接折叠为低价值（0 Token 消耗）
- [ ] AI 分析层：结合用户「自然语言偏好」，输出结构化结果（重要度 `high / medium / low`、一句话摘要、分类标签、活动/截止时间提取）
- [ ] 简报生成：支持生成与缓存「今日简报」与「本周重要汇总」

### 1.4 Web 仪表盘 UI
- [ ] 顶部「今日 / 本周 AI 简报」切换卡片（突出学校活动、截止日期、重要通知）
- [ ] 下方按重要度分级的邮件卡片流，低价值噪音默认折叠
- [ ] 多维度筛选（按邮箱账户、重要度、标签、未处理/收藏状态）
- [ ] 邮件原文查看抽屉/弹窗 + 本地状态标记（已处理、收藏，不改动原邮箱）
- [ ] 设置页：邮箱管理、AI 模型配置、自然语言偏好编辑、VIP/屏蔽规则管理
- [ ] 一键启动脚本与基础测试

---

## Phase 2：v0.2 — 邮箱生态扩展 + 对话式 Email Agent

**目标**：接入 Gmail，并把后端 `agent/` 升级为具备工具调用与多轮检索能力的交互式邮件 Agent。

- [ ] **Gmail OAuth2 Provider**：基于 `MailProvider` 抽象接入 Google 邮箱（以及可选 Outlook/Microsoft 365）
- [ ] **Tool-Calling Agent（LangGraph / ReAct）**：
  - 提供工具集：`search_emails`、`get_email_detail`、`list_upcoming_events`、`filter_by_account`、`manage_rules`
  - 前端新增侧边栏 Agent 对话窗，支持自然语言提问（如“这周南科大有哪些 AI 讲座？按时间排一下”）
- [ ] **语义检索（RAG）**：为历史邮件建立本地向量索引，支持跨时间模糊语义查找
- [ ] **附件摘要**：支持解析 PDF / Word 等学校通知附件内容

---

## Phase 3：v0.3+ — 完整 Ambient Email Agent

**目标**：从“被动打开看”进化为“主动感知、持续学习、可控执行”的个人助理。

- [ ] **长期记忆（Memory）与反馈闭环**：用户在卡片上点击“这封其实重要 / 不重要”，Agent 自动沉淀用户画像并优化后续分级
- [ ] **日历与待办联动**：将识别出的学校活动与截止日期一键导出 `.ics` 或写入 macOS Apple Calendar / Reminders
- [ ] **Human-in-the-Loop 写操作**：支持 Agent 起草回复邮件、标记原邮箱已读或归档，执行前暂停等待人工批准
- [ ] **被动推送渠道**：支持每日早报定时推送到飞书 / 微信 / Telegram / 邮件
- [ ] **MCP Server 暴露**：将多邮箱聚合与查询能力封装为标准 MCP Server，供其他 AI 工具调用

---

## 💡 灵感收集箱（Ideas Backlog）

> 随时记录开发和使用过程中冒出来的点子，定期评估并归入上方对应阶段。

| 日期 | 想法描述 | 归属阶段 | 状态 |
| :--- | :--- | :--- | :--- |
| 2026-12-10 | 后续需要接入谷歌邮箱（Gmail OAuth2） | Phase 2 | 待排期 |
| 2026-12-10 | 将项目演进为个人实操的 AI Agent 项目（Tool-Calling / Memory / HITL / MCP） | Phase 2~3 | 已规划 |
