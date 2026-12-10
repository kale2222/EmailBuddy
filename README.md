# EmailBuddy

一个本地运行的多邮箱聚合与 AI 邮件伙伴（Mail Agent），帮助你把高校邮箱、QQ 邮箱和各类企业邮箱集中到一起，自动过滤低价值噪音，快速掌握今日动态与本周重要事项（如学校活动、学术通知、截止日期等）。

## 核心特性（v1.0 已发布）

- **多邮箱只读聚合 + 2 秒极速增量**：支持标准 IMAP（QQ 邮箱、腾讯企业邮/南科大/企微邮箱、163、Coremail 及自定义 IMAP），内置分步授权码引导，`EXAMINE` 协议级只读绝不改动原邮箱，`UIDNEXT` 探测实现无新邮件 2 秒同步。
- **两段式省 Token 分流 + 行动意图四分法**：本地 VIP / 屏蔽名单 / 验证码 / 非高校退订头 0 Token 规则前置（含 `.edu.cn` 防漏判守卫）+ OpenAI 兼容模型（DeepSeek / 通义千问 / OpenAI / 本地 Ollama）生成「待办与截止 / 活动与机会 / 值得了解 / 已过滤噪音」四分法、动态过期提醒与高校活动相关度排序。
- **极简可溯源早报 + 同主题往返折叠**：顶部单栏去重 Top 5 早报点击直达原文；同主题往返邮件自动合并，抽屉内可展开历史往返；支持 `/` 秒搜、切回标签页静默刷新、待办桌面提醒与配置一键 JSON 备份。
- **面向 Agent 演进**：Python (FastAPI + SQLite WAL + 版本化迁移 + 异步 SSE) + React (TanStack Query + Radix/shadcn) 分层架构，下一步 v2.0 可平滑升级为 Gmail + Tool-Calling / RAG 个人 Email Agent。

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
