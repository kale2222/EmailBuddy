# EmailBuddy

一个本地运行的多邮箱聚合与 AI 邮件伙伴（Mail Agent），帮助你把高校邮箱、QQ 邮箱和各类企业邮箱集中到一起，自动过滤低价值噪音，快速掌握今日动态与本周重要事项（如学校活动、学术通知、截止日期等）。

## 核心特性（MVP 规划）

- **多邮箱只读聚合**：支持标准 IMAP（QQ 邮箱、163、高校企业邮/Coremail/腾讯企业邮及自定义 IMAP），绝不改动原邮箱状态，并为后续接入 Gmail OAuth2 预留抽象层。
- **两段式 AI 筛选与简报**：本地 VIP/屏蔽规则 + OpenAI 兼容模型（支持 DeepSeek、通义千问、OpenAI、Gemini、本地 Ollama）生成今日/本周简报、单封邮件一句话摘要与活动时间提取。
- **面向 Agent 演进**：采用 Python (FastAPI + SQLite) + React (Vite + Tailwind) 分层架构，后续可平滑升级为具备 Tool-Calling、Memory、Human-in-the-Loop 与 MCP 能力的个人 Email Agent。

## 项目文档

- 简洁版产品方案（含 Mermaid 流程图）：[docs/PRD_BRIEF.md](docs/PRD_BRIEF.md)
- 完整版 PRD（工程与 AI PM 指标）：[docs/PRD.md](docs/PRD.md)
- 竞品分析报告（商业 + 开源）：[docs/COMPETITIVE_ANALYSIS.md](docs/COMPETITIVE_ANALYSIS.md)
- 路线图与灵感收集箱：[docs/ROADMAP.md](docs/ROADMAP.md)
- 协作规范与开发约束：[AGENTS.md](AGENTS.md)

## 快速开始

> 当前项目处于初始化阶段，MVP 代码搭建完成后将在此补充一键启动命令与环境配置说明。
