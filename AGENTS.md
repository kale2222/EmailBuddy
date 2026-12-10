# AGENTS.md

本文件面向所有在本仓库协作开发的 AI Agent 与开发者，定义了项目定位、架构边界、Git 提交规范及规划维护流程。

## 1. 项目概述

**邮件助手（Mail Assistant）** 是一个本地运行的多邮箱聚合与 AI 简报助手，用于整合高校邮箱（如南科大、深理工）、QQ 邮箱及各类企业邮箱，自动过滤低价值噪音，生成每日/每周重要邮件简报与活动/截止日期提醒。

本项目同时作为 **AI Agent 工程实践载体**：MVP 先用轻量、高可靠的结构化流水线跑通核心价值，后续逐步演进为具备 Tool-Calling、Memory、Human-in-the-Loop 与 MCP 能力的个人 Ambient Email Agent。

## 2. 技术栈与目录规划

- **后端**：Python 3.13 + `uv` + FastAPI + SQLite + `imap-tools` + `openai` SDK（兼容任意 OpenAI 格式模型/Ollama）+ `pydantic`
- **前端**：React + TypeScript + Vite + Tailwind CSS + Lucide Icons
- **目录结构（演进目标）**：
  ```text
  ├── AGENTS.md            # 本协作规范
  ├── README.md            # 项目说明与启动指南
  ├── docs/
  │   └── ROADMAP.md       # 长期规划、里程碑进度与灵感收集箱
  ├── backend/
  │   ├── app/
  │   │   ├── api/         # FastAPI 路由
  │   │   ├── db/          # SQLite 模型、迁移与本地加密工具
  │   │   ├── providers/   # 邮箱接入抽象层（IMAP -> 未来 Gmail OAuth）
  │   │   ├── agent/       # AI 分析/简报流水线（未来演进为 Agent）
  │   │   └── services/    # 同步调度、规则引擎与业务编排
  │   └── tests/           # 后端单元测试
  └── frontend/            # React + Vite Web 仪表盘
  ```

## 3. 核心开发规则

### 3.1 Git 提交规范（必须遵守）
- **每次有大的改动之后，必须主动提交一次 Git**（例如：完成一个功能模块、新增/重构核心接口、完成前端关键页面、更新重要架构或文档）。
- 提交前必须检查 `git status` 和 `git diff`，确认未混入任何敏感文件（`.env`、`data/`、`*.db`、密钥文件）。
- Commit message 使用简洁清晰的 Conventional Commits 风格，例如：
  - `chore: initialize repository, AGENTS.md and roadmap`
  - `feat(imap): implement multi-account IMAP sync provider`
  - `feat(agent): add structured email triage and daily briefing pipeline`
  - `fix(ui): collapse low-priority emails by default`

### 3.2 规划与灵感维护（必须遵守）
- 项目的完整规划保存在 [docs/ROADMAP.md](docs/ROADMAP.md)。
- **每当用户提出突发想法、新需求或后续优化点时**，及时将其记录到 `docs/ROADMAP.md` 的「灵感收集箱（Ideas Backlog）」或对应版本规划中，避免遗漏。
- 每完成一个里程碑任务后，同步勾选更新 `docs/ROADMAP.md` 中的进度状态。

### 3.3 隐私与安全红线
- **MVP 阶段严格保持对原邮箱只读**：绝不在 IMAP 服务器上执行删除、移动、修改已读状态等写操作；“已处理 / 收藏”仅保存在本地 SQLite。
- **敏感凭据本地加密**：邮箱授权码、AI API Key 存储在本地 SQLite 时需使用本地密钥加密，禁止明文写入日志或返回给前端。
- 严禁将任何个人邮件内容、授权码、API Key、`.env` 或本地数据库提交到 Git。

### 3.4 可扩展性原则
- **邮箱接入解耦**：所有邮箱同步逻辑必须通过 `providers/` 下的抽象基类（如 `MailProvider`）实现，确保后续新增 Gmail OAuth2 / Outlook OAuth2 时不影响同步主流程。
- **AI 模块解耦**：`agent/` 目录保持独立清晰的输入/输出 Schema（Pydantic），MVP 先采用「本地规则分流 + LLM 结构化输出」，后续可无痛切换为 LangGraph / ReAct / Tool-Calling Agent。
- **先验证再交付**：每次功能改动后运行相关测试或启动检查，确保前后端均可正常运行后再提交。
