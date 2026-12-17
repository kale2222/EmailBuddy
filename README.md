# EmailBuddy

一个**本地优先、严格只读**的多邮箱聚合与 AI 邮件助手，帮助你把多个邮箱（高校邮箱、QQ 邮箱、企业微信邮箱、163、Gmail 等）集中到一个清爽的工作台里，自动过滤低价值噪音，生成每日/每周可溯源简报，并通过对话式 AI 助手快速检索邮件与起草回复。

## 核心特性

- **多邮箱严格只读聚合**：支持标准 IMAP（QQ 邮箱、腾讯企业邮/企微邮箱、163、Coremail、自定义 IMAP）以及 Gmail OAuth2 官方授权；协议级只读绝不删除、移动或修改原邮箱状态，后端定时静默增量同步。
- **两段式省 Token 分流 + 行动意图四分法**：本地确定性规则引擎（VIP / 屏蔽名单 / 验证码 / 已撤回 / 非高校退订头）0 Token 拦截噪音，再由任意 OpenAI 兼容模型（DeepSeek / OpenAI / 通义千问 / 本地 Ollama）生成「待办与截止 / 活动与机会 / 值得了解 / 已过滤噪音」四分法、精准截止日期提取与低置信噪音保护。
- **可溯源简报与专项雷达（Focus Radar）**：顶部每日/每周简报每一条结论均可点击直达原文，数据变化时后台自动刷新；支持开启最多 2 个带有效期的「专项雷达」，命中邮件绝不进噪音队列并按时间线跨邮箱聚合。
- **对话式 Email Agent + 个人画像与素材库**：基于 `PydanticAI` + `jieba` 中文 FTS5 全文检索，支持跨邮箱查件、日程冲突核查、引用个人文字素材库生成结构化回复草稿卡（绝不自动代发），并内置历史邮件画像自举帮助快速定制偏好。
- **隐私安全**：所有邮件、索引与会话均保存在本地 `data/` 目录，邮箱授权码与 API Key 采用本地密钥加密存储。

## 快速开始

前置条件：本机已安装 [`uv`](https://docs.astral.sh/uv/)（Python 3.13+）和 `Node.js`（v20+）。

```bash
# 1. 安装后端依赖
cd backend && uv sync

# 2. 安装前端依赖
cd ../frontend && npm install

# 3. 一键启动开发模式（前端 http://127.0.0.1:5173，后端 http://127.0.0.1:8000）
cd .. && ./scripts/dev.sh
```

### macOS 一键安装桌面 App（推荐日常使用）

```bash
./scripts/install_mac_app.sh
```

安装完成后，在「应用程序」或 Spotlight（`⌘ + Space` 搜索 `EmailBuddy`）即可一键启动独立桌面窗口，也可以直接拖进 Dock 栏。采用按需启动模式（点击 App 才拉起本地单进程后端，无需开启开机常驻）；如需手动停止本地后端，运行 `./scripts/stop_server.sh`。

启动后在浏览器打开 `http://127.0.0.1:5173`，点击右上角「设置」添加邮箱账户并配置 OpenAI 兼容模型（如 DeepSeek / OpenAI / 本地 Ollama）即可开始使用。

## 技术栈

- **后端**：Python 3.13 + FastAPI + SQLite (WAL + FTS5 + `jieba`) + `PydanticAI` + `imap-tools`
- **前端**：React + TypeScript + Vite + Tailwind CSS + TanStack Query + Radix UI（设计规范见 [docs/DESIGN.md](docs/DESIGN.md)）

## 运行测试

```bash
# 后端单元测试
cd backend && uv run pytest -v

# 离线脱敏评测基准（0 Token）
cd backend && uv run python evals/run_eval.py --mode offline

# 前端构建检查
cd frontend && npm run build
```
