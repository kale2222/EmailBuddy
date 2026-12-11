# AGENTS.md

本文件面向所有在本仓库协作开发的 AI Agent 与开发者，定义了项目定位、架构边界、Git 提交规范及规划维护流程。

## 1. 项目概述与个人定位

**EmailBuddy（邮件伙伴）** 是一个本地运行的多邮箱聚合与 AI 简报助手，用于整合高校邮箱（如南科大、深理工）、QQ 邮箱及各类企业邮箱，自动过滤低价值噪音，生成每日/每周重要邮件简报与活动/截止日期提醒。

本项目同时服务于两个核心目标：
1. **AI 产品经理（AI PM）求职作品集与全链路闭环实践**：项目主导者的求职方向是 **AI 产品经理**。因此所有开发过程必须遵循规范的产品经理闭环——**痛点定义 → 竞品分析 → PRD 与信息架构 → MVP 落地 → AI 评测（Eval/Badcase 分析）→ 用户反馈与迭代复盘**，并沉淀清晰、可对外展示的产品文档。
2. **AI Agent 工程实践载体**：MVP 先用轻量、高可靠的结构化流水线跑通核心价值，后续逐步演进为具备 Tool-Calling、Memory、Human-in-the-Loop 与 MCP 能力的个人 Ambient Email Agent。

## 2. 技术栈与目录规划

- **后端**：Python 3.13 + `uv` + FastAPI + SQLite + `imap-tools` + `openai` SDK（兼容任意 OpenAI 格式模型/Ollama）+ `pydantic`
- **前端**：React + TypeScript + Vite + Tailwind CSS + Lucide Icons
- **目录结构（演进目标）**：
  ```text
  ├── AGENTS.md            # 本协作规范
  ├── README.md            # 项目说明与启动指南
  ├── docs/
  │   ├── COMPETITIVE_ANALYSIS.md  # 竞品分析报告（开源 + 商业产品）
  │   ├── PRD.md                   # 产品需求文档（MVP 范围、用户旅程、AI 交互与非目标）
  │   ├── EVALS.md                 # AI 评测指标、测试集、Badcase 复盘与 Prompt 迭代记录
  │   └── ROADMAP.md               # 长期规划、里程碑进度与灵感收集箱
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
- 每完成一个路线图任务后，同步勾选 `docs/ROADMAP.md` 对应条目并在条目/版本标题后标注「（已落地）」（若来自灵感收集箱，同步将状态更新为「已落地」）。

### 3.3 AI 产品经理闭环规范（必须遵守）
由于本项目同时是 **AI 产品经理求职作品集**，每个版本迭代必须保持完整的产品闭环，不跳过分析直接盲目堆功能；同时始终坚持 **「美观、实用、克制第一，绝不为了面向面试官炫技而把产品搞笨重」**：
1. **先分析再定义**：重大方案前先沉淀 [docs/COMPETITIVE_ANALYSIS.md](docs/COMPETITIVE_ANALYSIS.md)（竞品洞察）与 [docs/PRD.md](docs/PRD.md)（用户痛点、场景、核心指标、MVP 边界与非目标）。
2. **明确核心指标与风险权重**：邮件分流场景中，**漏判重要邮件（False Negative）的代价远高于误报噪音（False Positive）**；产品与 Prompt 设计必须围绕“高召回率 + 可解释性 + 零幻觉溯源”展开。
3. **建立 AI 评测闭环**：在 [docs/EVALS.md](docs/EVALS.md) 中维护脱敏测试集、核心评测指标（分类准确率/重要邮件召回率/时间抽取准确率/单封成本与延迟）以及 Badcase 复盘和 Prompt 迭代日志。
4. **真实使用驱动迭代**：每次真实使用后记录体验问题与用户反馈，作为下一个版本优化的依据。

### 3.4 全栈与 AI Agent 架构师评审机制（必须遵守）
在启动每个重要版本或新架构模块（如 Agent、长期记忆、RAG、新数据源）**动代码之前**，以及完成核心模块后，主动切换至 **「全栈 + AI Agent 架构师」** 视角进行一次快速评审，重点检查 5 件事：
1. **轻量化与依赖权衡**：是否引入了不必要的重型框架或额外模型/API 约束（如 DeepSeek 无 Embedding 接口时优先用 SQLite FTS5 + Agentic Search，而非硬上几百 MB 本地向量库）？优先用深模块、小接口把复杂度封装在清晰接缝（Seam）之后。
2. **上下文工程（Context Engineering）与成本封顶**：工具返回必须采用「渐进式披露」（先紧凑索引、按需读全文），做好旧工具结果瘦身、超长会话压缩与 Prompt 前缀缓存（Prefix Caching），防止越聊越贵、越聊越傻。
3. **确定性护栏与零幻觉**：外部引用 ID（如 `email_id`）必须走代码强校验，Agent 循环必须设 `max_steps` 上限，结构化草稿/输出走强类型 Schema 而不靠脆弱正则猜测。
4. **前台极简、后台可观测**：前端界面保持美观克制，不堆砌工程调试细节；后端静默落库工具调用、延迟与 Token Trace，为后续评测与迭代留足数据。
5. **参考开源成熟范式**：遇到关键架构决策时，主动对标业界与高 Star 开源项目的成熟设计（如 PydanticAI / Mem0 / Open WebUI / Shortwave），以大白话讲清“为什么选它、不选别的”。

### 3.5 技能包（Skills）按需协作策略
面对不同任务，主动选用轻量、高价值的 Skill 提升质量，但绝不机械套用笨重流程：
- **大版本方案澄清**：主动用 `/grill-me`（`/grilling`）分轮追问，把痛点、边界与取舍聊透再写规划；
- **新模块接口设计**：参考 `/codebase-design` 的深模块与接缝（Seam）原则，防止接口蔓延；
- **核心确定性逻辑**（规则引擎、上下文裁剪、FTS5 检索、记忆合并）：按 `/tdd` 先写测试再实现；
- **疑难 Bug 排查**：按 `/diagnosing-bugs` 先建最小复现闭环再根治；
- **大版本交付前自检**：按需用 `/code-review` 做双轴（规范 + 需求）独立复查。

### 3.6 隐私与安全红线
- **MVP 及 v2.x 阶段严格保持对原邮箱只读**：绝不在 IMAP/Gmail 服务器上执行删除、移动、修改已读状态或自动发件等写操作；“已处理 / 收藏 / 会话记录 / 草稿”仅保存在本地 SQLite。
- **敏感凭据本地加密**：邮箱授权码、OAuth Token、AI API Key 存储在本地 SQLite 时需使用本地密钥加密，禁止明文写入日志或返回给前端。
- 严禁将任何个人邮件内容、授权码、API Key、`.env` 或本地数据库提交到 Git。

### 3.7 可扩展性原则
- **邮箱接入解耦**：所有邮箱同步逻辑必须通过 `providers/` 下的抽象基类（如 `MailProvider`）实现，确保新增 IMAP / Gmail OAuth2 / Outlook OAuth2 时不影响同步主流程。
- **AI 模块解耦**：`agent/` 目录保持独立清晰的输入/输出 Schema（Pydantic），从结构化分流流水线平滑演进至 `PydanticAI` Tool-Calling Agent 与分层长期记忆。
- **先验证再交付**：每次功能改动后运行相关测试或启动检查，确保前后端均可正常运行后再提交。

### 3.8 前端视觉与交互规范（必须遵守）
- 凡涉及前端页面修改或新增功能界面（包括 v2.0 Agent 侧边栏），**动代码前必须先阅读并严格遵循 [docs/DESIGN.md](docs/DESIGN.md)**。
- 坚持「Apple 原生极净通透风（Apple Crisp Native）」体系（纯白 `#FFFFFF` / 冷灰侧栏 `#F5F6F8` / 墨水 `#1D1D1F` / 苹果蓝 `#0071E3`），严禁退回发黄暖纸风、`violet` 紫色、`<Sparkles />` 图标与卡片套卡片，复用 `frontend/src/components/ui/` 与 `ProviderIcon.tsx` 统一原语。
