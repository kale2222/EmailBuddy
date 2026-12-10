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
- AI 评测报告与 Prompt 迭代日志：[docs/EVALS.md](docs/EVALS.md)
- 路线图与灵感收集箱：[docs/ROADMAP.md](docs/ROADMAP.md)
- 协作规范与开发约束：[AGENTS.md](AGENTS.md)

## 快速开始（v0.1）

前置条件：本机已安装 `uv`（Python 3.13+）和 `Node.js`（v20+）。

```bash
# 1. 安装后端依赖
cd backend && uv sync

# 2. 安装前端依赖
cd ../frontend && npm install

# 3. 一键启动前后端（默认端口：前端 5173，后端 8000）
cd .. && ./scripts/dev.sh
```

启动后在浏览器打开 `http://127.0.0.1:5173`，点击「添加邮箱账户」与「配置 AI 模型」即可开始使用。所有数据仅保存在本地 `data/` 目录（已被 `.gitignore` 屏蔽），邮箱授权码与 API Key 均采用本地密钥加密存储。
