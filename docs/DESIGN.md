---
version: "3.0"
name: EmailBuddy Design System (Three-Pane Calm Workspace + Editorial Briefing)
derivedFrom: "Mail-0/Zero × RSSNext/Folo × Cora × Linear Light Craft"
description: "EmailBuddy 前端设计规范 v3.0 — 常驻三栏主从工作台 + 右侧无边框头版杂志晨报 + 18 个严格收敛的 Tailwind v4 @theme 语义 Token + 自托管 Inter Variable 排版。"
---

# EmailBuddy 设计规范（DESIGN.md v3.0）

> 本文档是 EmailBuddy 前端视觉、空间架构、文案与交互的唯一真相源。所有组件、弹窗、面板必须严格遵守本规范，**严禁在组件内散落手写 Hex 色值**，全部引用 `frontend/src/index.css` `@theme` 定义的 18 个语义 Token。

---

## 1. 空间骨架：双栏清爽杂志工作台（左栏分类 + 右栏晨报置顶与零外框邮件流）

采用 **经典双栏主工作台 + 按需滑入阅读区 + 右下角悬浮问伙伴**，兼顾宽阔呼吸感与高频中文扫读效率：

1. **左栏（Left Nav · `216px` 固定，`bg-sidebar` `#F7F7F8`）**：
   - 顶部品牌标识 + 安静同步按钮 + `⌘K` 全局搜索/命令面板入口；
   - 视图分类（全部视图、我的收藏、待办与截止、活动与机会、值得了解、已过滤噪音）；
   - 邮箱列表 + 底部设置入口与「原邮箱严格只读」保障；
   - 无重边框，仅靠 `border-r border-hairline`（1px `#E5E5E7`）区隔。
2. **右栏主画布（Main Canvas · `flex-1`，纯白 `bg-canvas` `#FFFFFF`）**：
   - **48px 极简顶栏**：仅放当前视图标题、单一时间范围切换（今天 / 近 7 天 / 全部）、轻量「隐藏已处理」开关与主 CTA「同步」。
   - **上方：Cora 式无边框头版晨报**：直接铺在纯白画布顶部（无灰底外框、无边框盒子），`24px` 粗体大标题 + 导语 + 清零仪式感 + 极简可点击 Top 5 要事列表（支持一键收起），与下方邮件流仅用一条 `1px border-hairline` 优雅分隔。
   - **下方：彻底零外框邮件流（居中 `max-w-[860px]`）**：邮件行直接铺在纯白画布上，行间仅 `border-y / divide-y border-hairline-soft`，**严禁 `rounded-xl border` 外框包住分组**；单行 `58px` 紧凑双行设计，Hover 原地替换时间戳；学术讲座、已结束活动、已过滤噪音统一收敛为 `32px` 纯文字折叠行。
3. **按需滑入侧栏 & 右下角悬浮「问伙伴」（Notion AI 风格）**：
   - 点击任意邮件或晨报条目，右侧平滑滑入无模糊 `Sheet`（200ms `animate-slide-in-right`），顶部提供 `[ 邮件原文 | 问伙伴 ]` 无缝切换；
   - 右下角常驻克制白底悬浮胶囊 **「问伙伴」**（`fixed right-6 bottom-6`），随时呼出全局对话助手；全局状态/画像提示置于底部居中胶囊 Toast，互不遮挡。

---

## 2. 18 个严格语义 Token（对应 `frontend/src/index.css` `@theme`）

| 分组 | Token（Tailwind 类名） | Hex | 用途 |
| :--- | :--- | :--- | :--- |
| **表面** | `canvas` | `#FFFFFF` | 中栏列表、右栏阅读/晨报/对话画布、弹窗主体 |
| **表面** | `sidebar` | `#F7F7F8` | 左栏导航、分段器底槽、次级表面、`<kbd>` 徽章 |
| **表面** | `hover` | `#F0F0F2` | 邮件行 Hover、侧栏 Hover、Ghost 按钮 Hover |
| **表面** | `selected` | `#EEF6FF` | 当前选中邮件行、激活胶囊浅底 |
| **线条** | `hairline` | `#E5E5E7` | 1px 三栏分界线、顶栏底线、输入框边框 |
| **线条** | `hairline-soft` | `#F0F0F2` | 1px 邮件行分隔线、内部分区细线 |
| **文字** | `ink` | `#111113` | 24px 晨报大标题、发件人、页面标题、激活态文字 |
| **文字** | `ink-secondary` | `#31302E` | 邮件核心摘要、晨报导语、原文正文 |
| **文字** | `ink-muted` | `#66666E` | 导航项、原邮件标题、副说明 |
| **文字** | `ink-faint` | `#9A9AA2` | 时间戳、分组计数、占位符、弱辅助提示 |
| **强调** | `accent` | `#0075DE` | 唯一结构强调色：主 CTA、引用角标、链接、焦点环 |
| **强调** | `accent-hover` | `#005BAB` | 主强调色 Hover / 按压态 |
| **语义** | `urgent` / `urgent-soft` | `#C8332B` / `#FDEBEC` | 待办与截止圆点、紧急 DDL 胶囊、错误提示 |
| **语义** | `event` / `event-soft` | `#DD5B00` / `#FFF3E8` | 活动与机会圆点、VIP 标记、收藏星标 |
| **语义** | `fyi` | `#2A9D99` | 值得了解圆点 |
| **语义** | `success` | `#1AAE39` | 已处理勾选、同步完成、只读保障图标 |

---

## 3. 排版与字号层级（6 档严格锁定）

- **自托管字体**：`@fontsource-variable/inter`（开启 `cv11, ss01`）+ `"PingFang SC", "Hiragino Sans GB", sans-serif`。
- **数字对齐**：所有计数、时间戳、倒计时强制 `tabular-nums`。
- **6 档字号阶梯**（最大/最小比 = `2.18`，拉出清晰视觉焦距）：
  - `24px` (`font-bold tracking-[-0.025em]`)：右侧晨报头版主标题
  - `20px` (`font-semibold tracking-[-0.02em]`)：右侧邮件正文标题
  - `15px` (`font-semibold tracking-[-0.015em]`)：顶栏视图标题、对话空态标题
  - `13.5px` (`font-medium` / `font-normal`)：邮件列表摘要、晨报正文、对话正文
  - `12px` (`font-normal`)：发件人名、次级说明、顶栏按钮
  - `11px` (`font-medium`)：分组 Eyebrow、时间戳、计数、`<kbd>`

---

## 4. 全站产品化文案规范（彻底清除工程黑话）

| ❌ 禁用工程黑话 | ✅ 消费级自然文案 |
| :--- | :--- |
| `0 Token 本地规则` / `0 Token 拦截` | `按你的规则` / `自动屏蔽` |
| `研判依据` / `AI 语义研判` | `为什么在这里` / `智能归类` |
| `纠偏分类` / `记入纠偏评测日志` | `移到…` / `已记住你的偏好` |
| `3 秒扫标题` | `展开查看` |
| `VIP 保底 · AI 研判` | `重要发件人` |

---

## 5. 反模式红线（Don'ts）

- ❌ **严禁盒子套盒子**（严禁给邮件分组套 `rounded-xl border` 外框、严禁在行右侧悬停按钮外加带阴影的卡片框）。
- ❌ **严禁散落手写 Hex**（如暖纸 `#FCFBF9` / `#FAECD8`、旧 Apple 灰 `#515154` / `#3A3A3C`、误用绿 Hover `#DCEEE6`）。
- ❌ **严禁引入 `violet` / `purple` 紫色、`<Sparkles />` 图标、渐变字或廉价毛玻璃**。
- ❌ **严禁在晨报与顶栏重复放两套冲突的时间切换器**。
