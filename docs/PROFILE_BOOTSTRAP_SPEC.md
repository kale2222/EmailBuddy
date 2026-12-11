# 工程设计方案：基于历史邮件的画像自举与筛选标准沉淀（Email Profile Bootstrap）

> **灵感来源**：借鉴 **Cora** 的 *「What I know about you — I skimmed your last 200 emails… Modify / Delete / Confirm」* 反向冷启动设计。
> **核心价值**：用 **1 张 SQLite 表 + 1 次低成本结构化 LLM 调用（~¥0.01）+ 暖纸审批卡片**，一箭双雕解决 **「新人零配置冷启动」** 与 **「透明可控的个人长期记忆 / 筛选标准沉淀」**，无需引入 Mem0 / Letta / Graphiti 等重型外部记忆框架。

---

## 1. 解决什么问题？

1. **消除新人冷启动空白页焦虑**：传统工具要新人手写“我是谁、我关注什么、什么该过滤”或从僵硬的 4 套模板里猜；反向冷启动在用户接完邮箱同步后，由 AI 主动交出基于真实邮件推断的“画像初稿”，用户只需做最轻松的 **确认 / 修改 / 删除** 判断题。
2. **用“真实证据”建立信任（防黑盒幻觉）**：每张画像卡片必须附带真实出现过的发件域/平台名作为证据（如 `sustech.edu.cn`、`openrouter.ai`、`arxiv.org`），用户一眼即可验证真伪，猜错 1 秒删除。
3. **画像直接编译为可执行筛选标准**：确认后的卡片不是纯展示文案，而是直接拼装成结构化偏好上下文，统一驱动 **Stage-2 分流打分（`analyzer.py`）**、**每日晨报（`briefing.py`）** 与 **v2.0 对话 Agent（`email_agent.py`）**。

---

## 2. 三段式极简工程架构（0 外部新依赖）

```text
用户接入邮箱完成首次拉取（本地 SQLite 已有近 14~30 天、最多 200 封邮件）
   │
   ▼
【Step 1：确定性 SQL/Python 预聚合（0 Token，耗时 < 20ms）】
   从本地 emails 表生成高信噪比压缩视图（绝不传完整 HTML 正文）：
   1. 已连接邮箱账号域（如 @mail.sustech.edu.cn、@gmail.com）
   2. Top 25 高频发件域及邮件数（如 sustech.edu.cn: 28, github.com: 12）
   3. 排除验证码/已撤回后，最近 120~180 封邮件的紧凑行摘要：
      `[域名 | 发件人 | 主题 | 前 50 字 snippet]`
   → 压缩后仅 ~3,500~5,000 input tokens（DeepSeek-V3 单次调用约 ¥0.01，耗时 3~5 秒）
   │
   ▼
【Step 2：单次 Pydantic 强类型 LLM 推断（ProfileInferenceResult）】
   生成 3~5 张结构化「画像认知卡」，严格收敛到 4 个实用维度：
   - identity_focus    ：身份、学科/职业方向与核心关注领域
   - important_circles ：重要机构、导师/工作圈层与高频关键域名
   - priority_signals  ：对你高价值的事项类型（如笔面试 / 作业 DDL / AI 活动）
   - noise_patterns    ：疑似低价值可折叠/屏蔽的来源特征
   * 防幻觉硬校验：代码层核验每张卡的 `evidence_domains` 必须真实存在于 Step 1 聚合清单中。
   │
   ▼
【Step 3：暖纸卡片流人工审批（Confirm / Modify / Delete）】
   落库为 `status = 'pending'`，前端按 `docs/DESIGN.md` 暖纸卡片展示：
   - [✓ 确认] → `confirmed`（立即生效为筛选标准与 Agent 长期记忆）
   - [✏️ 修改] → 行内编辑标题/描述/筛选指令后保存为 `confirmed`
   - [🗑️ 删除] → `rejected`（记录拒选原因/内容，后续增量体检绝不重复推荐）
```

---

## 3. 数据模型设计（仅新增 1 张 SQLite 表）

```sql
CREATE TABLE IF NOT EXISTS user_profile_cards (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    card_type         TEXT NOT NULL,               -- identity_focus | important_circles | priority_signals | noise_patterns
    title             TEXT NOT NULL,               -- 简短标题，如 "AI 工具、学术科研与高校学习"
    description       TEXT NOT NULL,               -- 带具体证据的自然语言描述（给人看）
    evidence_json     TEXT NOT NULL DEFAULT '[]',  -- 经代码校验的真实发件域/关键词列表
    triage_directive  TEXT NOT NULL,               -- 确认后喂给分流器与 Agent 的精炼标准（给模型看）
    status            TEXT NOT NULL DEFAULT 'pending', -- pending | confirmed | rejected
    source            TEXT NOT NULL DEFAULT 'inferred', -- inferred | manual | feedback
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profile_cards_status ON user_profile_cards(status, updated_at DESC);
```

### Pydantic 输出 Schema
```python
class InferredProfileCard(BaseModel):
    card_type: Literal["identity_focus", "important_circles", "priority_signals", "noise_patterns"]
    title: str = Field(min_length=2, max_length=60)
    description: str = Field(min_length=10, max_length=320)
    evidence_domains: list[str] = Field(default_factory=list, max_length=8)
    triage_directive: str = Field(min_length=6, max_length=160)

class ProfileInferenceResult(BaseModel):
    cards: list[InferredProfileCard] = Field(min_length=1, max_length=5)
```

---

## 4. 闭环联动：确认后的卡片如何驱动全链路？

1. **统一偏好编译函数 `compile_active_preference(db)`**：
   - 将所有 `status = 'confirmed'` 卡片的 `triage_directive` 按固定排序拼装成稳定的「已确认个人筛选标准」块（保持字节稳定，**不破坏 DeepSeek Prefix Caching**！），并保留设置页原有的手写补充偏好框向后兼容。
   - 同时注入到：
     - [analyzer.py](../backend/app/agent/analyzer.py)（阶段二分类与相关度打分）
     - [briefing.py](../backend/app/agent/briefing.py)（每日/本周晨报重点排序）
     - [context.py](../backend/app/agent/context.py)（`v2.0` Agent 静态系统前缀）
2. **噪音卡顺手一键转规则**：
   - 当用户确认 `noise_patterns` 卡片时，提供可选勾选「顺便将这些发件域加入 0 Token 屏蔽规则」，直接写入现有 `rules` 表。
3. **低成本增量演化（替代重型记忆框架）**：
   - 不在每轮对话里实时改写记忆；当新增邮件满 50 封或 `feedback_logs` 新增 ≥ 5 条纠偏记录时，设置页/侧栏给出安静提示 **「根据近期新邮件更新对你的了解」**；
   - 点击后把已有 `confirmed` 与 `rejected` 卡片连同近期增量一起传给同一个推断接口，仅生成 **1~2 张增量建议卡（`pending`）** 供用户审批。

---

## 5. 边界条件与工程护栏

| 边界场景 | 处理策略 |
| :--- | :--- |
| **新用户邮箱邮件太少（< 15 封）** | 跳过推断，提示「同步更多邮件后可一键生成专属画像」，先走中立通用默认规则 |
| **模型编造不存在的平台/域名证据** | 代码层将 `evidence_domains` 与 SQL 聚合出的真实域名集合求交集，自动剔除未出现过的幻觉证据 |
| **首同步与批量分析的先后时机** | 首次接入邮箱拉取邮件后、批量 AI 分流前，可优先花 ~4 秒运行画像自举；用户确认后直接按专属标准跑首轮分流，避免重复消耗 Token（支持一键“跳过，先用默认”） |
| **隐私与安全** | 数据 100% 存储在本地 SQLite；推断请求仅含脱敏元数据与 50 字摘要（且包裹 `<untrusted_email_content>` 防注入隔离），使用本地 Ollama 时全程不出本机 |
| **视觉一致性** | 严格遵循 [DESIGN.md](./DESIGN.md)：暖纸底色 `#FCFBF9` / `#F5F3EE`，左侧弱化 `修改 / 删除` 按钮，右侧深墨绿 `#1E5643` 主确认按钮 |

---

## 6. API 与前端最小交付接口

- `POST /api/profile/bootstrap`：基于本地最近邮件（最多 200 封）执行预聚合 + 1 次 LLM 推断，返回新生成的 `pending` 卡片列表
- `GET /api/profile/cards`：读取全部画像卡片（按 `pending` / `confirmed` 分组）
- `PATCH /api/profile/cards/{id}`：修改卡片内容或切换状态（`confirmed` / `rejected`），确认时自动刷新编译后的活跃偏好
- `POST /api/profile/cards`：允许用户手动新增 1 条自定义记忆卡
- **前端入口**：
  - 首次同步完成出现待确认卡片时，顶部轻柔展示「EmailBuddy 初步了解了你的邮件习惯 · 查看 4 条确认」引导卡片；
  - 设置页「AI 与偏好」内新增 **「EmailBuddy 对你的了解」** 卡片管理区，支持随时重新体检、编辑、新增或删除。
