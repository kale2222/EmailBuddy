# EmailBuddy v0.1 产品需求文档（PRD — 完整工程与 PM 版）

- **文档版本**：v0.1
- **对应阶段**：Phase 1 — 最小可用验证版（MVP Core）
- **关联文档**：[竞品分析](COMPETITIVE_ANALYSIS.md) · [简洁版方案](PRD_BRIEF.md) · [路线图](ROADMAP.md)

---

## 1. 背景、痛点与核心假设

### 1.1 目标用户与核心痛点
- **目标用户**：同时拥有多个高校邮箱（如南科大、深理工等 Coremail/腾讯企业邮）、QQ 邮箱及其他个人/工作邮箱的高校学生与科研人员。
- **核心痛点**：
  1. **多端割裂**：每天需要在多个网页/客户端间切换检查新邮件，极易遗漏低频但关键的高校邮箱。
  2. **信噪比低**：验证码、营销推广、平台自动通知占比高，掩盖了校园活动、学术讲座、作业/申报 DDL 等高价值信息。
  3. **现有工具缺位**：头部 AI 邮件工具（Shortwave、Notion Mail、Superhuman、Inbox Zero）几乎只支持 Gmail/Outlook 且为云端托管，无法覆盖国内高校 IMAP 邮箱，也难以满足本地隐私需求。

### 1.2 v0.1 核心验证假设
> **假设 H1**：通过本地只读聚合多邮箱（IMAP）+ 以「行动意图四分法」呈现单封 AI 摘要与关键时间信息，用户每日处理多邮箱信息的时间可压缩至 **1 分钟以内**，且不会因 AI 分类错漏重要邮件而放弃使用。

---

## 2. 版本边界（Scope & Non-Goals）

### 2.1 In-Scope（v0.1 必须交付）
1. **多邮箱账户管理（只读 IMAP）**
   - 支持添加、编辑、删除、启用/禁用多个 IMAP 账户。
   - 内置常见邮箱 IMAP 预设（QQ 邮箱、163 邮箱、腾讯企业邮、网易企业邮、Coremail 高校通用模板、自定义 IMAP）。
   - 提供「测试连接」按钮，返回清晰的成功/失败原因（如认证失败、端口超时、需开启 IMAP 服务或使用授权码）。
   - 授权码在写入 SQLite 前使用本地对称密钥（Fernet）加密，接口绝不回传明文。
2. **只读增量同步引擎**
   - 通过 `MailProvider` 抽象基类隔离协议细节，v0.1 实现 `IMAPProvider`。
   - 严格只读：使用 `peek=True` / 只读方式拉取，绝不修改服务器已读/未读状态、不移动、不删除。
   - 首次同步拉取最近 7 天；后续按账户记录的 `last_uid` / 时间窗口执行增量拉取，并以 `(account_id, message_uid)` 或 `message_id` 去重。
   - 自动处理中文邮件常见编码（UTF-8 / GBK / GB18030 / Big5），抽取纯文本与清洗后的安全 HTML。
3. **AI 行动意图四分法分析流水线**
   - OpenAI 兼容客户端，支持前端配置 `base_url`、`api_key`（加密存储）、`model_name`，并提供「测试模型连通」功能。
   - 支持用户编辑「我的关注偏好」（提供面向高校学生的默认模板，可自由修改）。
   - 对每封尚未分析的邮件异步/批量调用 LLM，使用 Pydantic 严格校验结构化 JSON 输出：
     - `category`: `"action_required"`（待办与截止） | `"event_opportunity"`（活动与机会） | `"fyi"`（值得了解） | `"noise"`（已过滤噪音）
     - `summary`: 20~50 字中文一句话核心摘要
     - `reason`: 10~25 字极简分流理由（提升可解释性）
     - `event_time`: 提取出的活动时间或截止时间（自然文本，如 `"12月12日 周四 14:00"`，无则为 `null`）
     - `event_location`: 提取出的地点/链接提示（无则为 `null`）
     - `tags`: 1~3 个简短中文标签（如 `["学术讲座", "南科大"]`）
   - Prompt 策略遵循 **高召回原则（宁可误报入待办/活动，绝不漏判入噪音）**。
   - 分析失败（如 API 超时、配额耗尽、JSON 解析异常）时保留邮件原文并标记 `analysis_status = failed`，支持重试，绝不阻塞邮件查看。
4. **本地 Web 仪表盘**
   - **顶部工具栏**：应用标题、上次同步时间、「同步并分析」按钮（带进行中状态）、邮箱来源筛选下拉框、跳转「设置页」入口。
   - **主视图（四分法分组卡片流）**：
     - 依次展示：`待办与截止` → `活动与机会` → `值得了解` → `已过滤噪音`（默认折叠，展示数量徽章，点击可展开）。
     - 每张卡片展示：发件邮箱来源标签、发件人、接收时间、AI 一句话摘要、关键时间/地点高亮胶囊（如有）、分流理由微字、原邮件标题。
     - 支持隐藏/显示「已处理」邮件，以及仅看「收藏」邮件。
   - **原文阅读抽屉**：点击卡片滑出右侧抽屉，展示完整主题、发件人、收件邮箱、时间、AI 分析详情与清洗后的邮件正文（安全渲染 HTML 或纯文本切换），提供本地「标记已处理」和「收藏」按钮。
   - **设置页**：Tab 1 邮箱账户管理；Tab 2 AI 模型配置与自然语言关注偏好。

### 2.2 Non-Goals（v0.1 刻意不做）
- 顶部聚合版「今日/本周 AI 简报」与时间线视图（规划至 v0.2）。
- 定时后台轮询与可配置拉取天数（规划至 v0.2）。
- VIP/屏蔽发件人规则引擎、噪音聚类计数抽屉与一键纠偏（规划至 v0.3）。
- Gmail / Outlook OAuth2 接入（规划至 v2.0）。
- 写邮件、回复、删除、标记原邮箱已读等写操作（规划至 v3.0+）。
- 多用户登录鉴权与云端部署（本项目定位本地单用户优先）。

---

## 3. 核心数据模型（SQLite Schema）

1. **`accounts`（邮箱账户表）**
   - `id`, `name`（显示名，如“南科大邮箱”）, `email`, `provider_type`（`"imap"`）, `imap_host`, `imap_port`, `use_ssl`, `encrypted_password`, `enabled`, `last_sync_at`, `last_uid`, `created_at`
2. **`emails`（邮件原文表）**
   - `id`, `account_id`, `message_uid`, `message_id`, `subject`, `sender_name`, `sender_email`, `received_at`, `snippet`, `body_text`, `body_html`, `is_handled`（本地已处理）, `is_starred`（本地收藏）, `analysis_status`（`pending` / `done` / `failed`）, `created_at`
   - 唯一约束：`UNIQUE(account_id, message_uid)`
3. **`email_analyses`（AI 分析结果表）**
   - `id`, `email_id`（唯一外键）, `category`, `summary`, `reason`, `event_time`, `event_location`, `tags_json`, `model_used`, `prompt_version`, `token_usage_json`, `created_at`
4. **`settings`（全局配置表，Key-Value）**
   - `ai_base_url`, `ai_api_key_encrypted`, `ai_model`, `user_preference_prompt`

---

## 4. 关键异常与边界处理

| 场景 | 预期处理策略 |
| :--- | :--- |
| 某一个邮箱 IMAP 登录失败或超时 | 单个账户失败不影响其他账户同步；前端顶部提示具体哪个邮箱失败及原因 |
| 高校邮箱正文为 GBK/GB18030 或超长 HTML | 统一编码回退解码；正文送给 LLM 前截断至安全字符上限（如 4000 字）并剥离 CSS/Script 标签，控制 Token 成本 |
| LLM 返回非标准 JSON 或接口限流 | 内置 JSON 提取兜底与最多 2 次指数退避重试；仍失败则标记 `failed`，允许用户在首页看到原邮件并手动重跑分析 |
| 首次使用尚未配置邮箱或 API Key | 首页展示清晰引导卡片，一键直达设置页 |
| HTML 邮件包含恶意脚本或外部追踪像素 | 前端渲染原文 HTML 时进行安全清洗（DOMPurify / iframe sandbox），防止 XSS |

---

## 5. 核心指标与 v0.1 验收标准

### 5.1 功能验收（Functional）
- [ ] 可成功添加至少 2 个不同类型 IMAP 邮箱并通过连接测试。
- [ ] 拉取近 7 天邮件后，原邮箱服务器上的未读状态与文件夹结构 100% 未被改动。
- [ ] 所有拉取到的邮件均可稳定完成四分法分类并展示在对应分组，噪音默认折叠。
- [ ] 点击任意卡片可在抽屉查看清晰无乱码的原邮件，本地「已处理 / 收藏」刷新页面后持久化保留。
- [ ] 敏感凭据（授权码、API Key）在数据库中为密文，日志与 API 响应中均无明文泄露。

### 5.2 AI 质量基线（供 v0.3 `EVALS.md` 持续追踪）
- **重要邮件召回率（Recall on `action_required` + `event_opportunity`）**：目标 ≥ 95%（优先杜绝漏判）。
- **结构化输出合法率**：≥ 99%（Pydantic 校验通过）。
- **单封邮件平均分析成本 & 耗时**：记录 `token_usage` 与响应时间，为 v0.3 混合分流降本提供基线。
