---
version: "2.0"
name: EmailBuddy Design System (Notion-Inspired Workspace)
derivedFrom: "Notion DESIGN.md (via getdesign)"
description: "EmailBuddy 前端工作台设计规范 — 以 Notion 清爽温和的生产力文档体系为底座，融合纯白无框邮件列表、单一自信蓝强调色、克制语义色阶与高频中文阅读纪律。"

colors:
  primary: "#0075de"
  primary-active: "#005bab"
  primary-soft: "#eef6ff"
  primary-tint: "#e7f3fd"
  on-primary: "#ffffff"

  canvas: "#ffffff"
  canvas-soft: "#f6f5f4"
  surface: "#ffffff"
  surface-hover: "#f0efee"
  hairline: "#e6e6e6"
  hairline-soft: "#f0efee"

  ink: "#000000"
  ink-secondary: "#31302e"
  ink-muted: "#615d59"
  ink-faint: "#a39e98"

  semantic-urgent: "#c8332b"
  semantic-urgent-bg: "#fdebec"
  semantic-event: "#dd5b00"
  semantic-event-bg: "#fff3e8"
  semantic-fyi: "#2a9d99"
  semantic-fyi-bg: "#e8f6f5"
  semantic-success: "#1aae39"
  semantic-success-bg: "#eaf8ed"
  semantic-noise: "#a39e98"

typography:
  font-sans: 'Inter, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
  font-mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
  page-title: { fontSize: "20px", fontWeight: 700, lineHeight: 1.3, letterSpacing: "-0.25px" }
  briefing-title: { fontSize: "15px", fontWeight: 700, lineHeight: 1.4, letterSpacing: "-0.2px" }
  section-title: { fontSize: "13px", fontWeight: 700, lineHeight: 1.4, letterSpacing: "-0.1px" }
  mail-summary: { fontSize: "13.5px", fontWeight: 500, lineHeight: 1.45, letterSpacing: "0" }
  body-md: { fontSize: "14px", fontWeight: 400, lineHeight: 1.65, letterSpacing: "0" }
  body-sm: { fontSize: "13px", fontWeight: 400, lineHeight: 1.45, letterSpacing: "0" }
  caption: { fontSize: "12px", fontWeight: 400, lineHeight: 1.4, letterSpacing: "0" }
  eyebrow: { fontSize: "11px", fontWeight: 600, lineHeight: 1.35, letterSpacing: "0.1px" }

rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  full: "9999px"

spacing:
  xxs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "28px"
  xxl: "32px"
---

# EmailBuddy 设计规范（DESIGN.md）

> 本文档固化 EmailBuddy 前端工作台的视觉系统、组件原语、信息密度纪律与交互标准。派生自 Notion 设计语言（`getdesign`），并针对**本地多邮箱聚合、高频中文扫读、AI 简报溯源与未来 Agent 侧边栏**进行深度裁剪与定制。所有页面、侧边栏、抽屉、弹窗与卡片**必须严格遵循本规范**。

---

## 1. 风格定位：Notion 清爽文档工作台（Paper-Calm Workspace）

- **产品气质**：像一张采光良好的整洁书桌——平静、克制、零压迫感、高信息效率的现代生产力工作台（对标 Notion / Notion Mail）。
- **核心原则**：
  - **纯白主工作区 + 柔和浅灰侧栏**：主邮件列表直接铺在纯白 `#ffffff` 画布上，左侧导航栏、AI 简报 Callout、搜索框底槽和折叠条使用温和浅灰 `#f6f5f4`，以极轻的明度差建立清晰层次，绝不刺眼，也不发黄发闷。
  - **单一结构强调色**：全站只使用 **Notion 自信蓝 `#0075de`** 表达主操作（CTA）、链接、激活指示与焦点环，绝不引入第二个结构强调色。
  - **克制的点缀语义色**：多色语义色（红 / 橙 / 青 / 绿）仅用于行动意图四分法的 **6px 圆点与极简时间/状态胶囊**，绝不用于涂满按钮、大面积背景或装饰边框。
  - **剪裁掉营销页噪音**：相比上游 Notion 官网规范，EmailBuddy 作为桌面端高频 Web App，**刻意移除**暗靛蓝夜空 Hero、64px 营销大标题、贴纸插画、紫色/粉色装饰色及营销页脚。

---

## 2. 色彩系统（Tokens，对应 `frontend/src/index.css`）

### 2.1 表面与文字阶梯

| 角色 | Token / Hex | 用途 |
| :--- | :--- | :--- |
| **主画布** | `canvas` `#ffffff` | 主工作区、邮件列表承载面、右侧阅读/Agent 抽屉、弹窗主体 |
| **柔和浅灰面** | `canvas-soft` `#f6f5f4` | 左侧导航栏、AI 简报 Callout 底面、搜索框底槽、分段器底槽、噪音折叠栏、设置页 Tab 栏 |
| **Hover 态** | `surface-hover` `#f0efee` | 邮件行 Hover、侧栏项 Hover、次级工具按钮 Hover |
| **选中态** | `primary-soft` `#eef6ff` | 当前选中邮件行高亮 |
| **极细分割线** | `hairline` `#e6e6e6` / `hairline-soft` `#f0efee` | 1px 区域边界、列表横线、输入框边框 |
| **主标题墨水** | `ink` `#000000` | 页面标题、发件人、分组标题、激活态文字 |
| **正文墨水** | `ink-secondary` `#31302e` | 邮件核心摘要、AI 简报正文、抽屉正文（比纯黑更耐读） |
| **次级文字** | `ink-muted` `#615d59` | 导航默认项、发件邮箱来源、辅助说明 |
| **弱化辅助文字** | `ink-faint` `#a39e98` | 原邮件标题、时间戳、占位符、分组计数 |

### 2.2 唯一结构强调色

- **Notion 自信蓝**：`#0075de`（Hover / 按压 `#005bab`、浅底 `#eef6ff` / `#e7f3fd`）
- **使用边界**：仅用于主按钮（「同步并分析」/「保存」）、焦点环、AI 简报引用溯源角标 `[1]`、当前活跃计数与文本链接。

### 2.3 行动意图四分法语义色（仅用于 6px 圆点与胶囊）

| 分类 / 状态 | 主色 | 浅底色 | 用途 |
| :--- | :--- | :--- | :--- |
| **待办与截止 / 紧急 DDL** | `#c8332b` | `#fdebec` | 紧急圆点、截止时间胶囊、错误提示 |
| **活动与机会 / VIP / 提醒** | `#dd5b00` | `#fff3e8` | 活动与竞赛圆点、讲座时间胶囊、VIP 标识 |
| **值得了解** | `#2a9d99` | `#e8f6f5` | 常规资料与课程通知圆点 |
| **完成 / 成功** | `#1aae39` | `#eaf8ed` | 同步完成、连接测试成功、已处理状态 |
| **已过滤噪音** | `#a39e98` | `#f6f5f4` | 默认折叠的验证码/推广噪音 |

---

## 3. 排版与阅读纪律

- **字体栈**：`Inter, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif`（单一无衬线家族贯通全站，干净利落）。
- **数字对齐**：所有计数、时间、倒计时、Token 统计与快捷键徽章一律启用 `font-variant-numeric: tabular-nums`（对应 OpenType `lnum` / `tnum`）。
- **字重对比**：标题与分组头用 `600/700` + 微紧字距（`-0.1px` ~ `-0.25px`）；列表摘要用 `500`；正文用 `400` 保持长时间阅读的轻松感。
- **正文阅读舒适区**：右侧抽屉邮件正文与 AI 简报正文限制 `max-w-[68ch]`，行高 `1.65 ~ 1.75`。

---

## 4. 形状、层级与微弱阴影

### 4.1 圆角梯度（刻意区分功能层级）

| Token | 像素 | 用途 |
| :--- | :--- | :--- |
| `rounded.xs` | `4px` | 表单输入框、行内来源标签、引用角标 `[1]`、快捷键 `<kbd>` |
| `rounded.sm` | `6px` | 侧栏导航项、邮件行 Hover/选中底、次级工具按钮、搜索框、折叠栏 |
| `rounded.md` | `8px` | 卡片内小型操作按钮、下拉菜单 |
| `rounded.lg` | `12px` | AI 简报 Callout 容器、弹窗、抽屉内独立面板 |
| `rounded.full` | `9999px` | 主操作 CTA 胶囊按钮（「同步并分析」）、时间/DDL 胶囊、状态徽章 |

### 4.2 层级与阴影（Barely-There Elevation）

- **Level 0（扁平，默认）**：仅靠 `1px solid #e6e6e6` 极细边框或 `#f6f5f4` 表面色差区分，**无阴影**（适用于邮件列表、AI 简报、侧栏）。
- **Level 1（微浮）**：极轻多层阴影 `0 1px 2px rgba(0,0,0,0.05), 0 2px 8px rgba(0,0,0,0.03)`（适用于激活态分段器按钮、悬浮工具条、下拉菜单）。
- **Level 2（浮层）**：柔和深层阴影 `0 12px 32px rgba(0,0,0,0.08), 0 2px 6px rgba(0,0,0,0.04)`（适用于设置弹窗、右侧抽屉、Toast）。

---

## 5. 核心组件规范（对应 EmailBuddy 页面）

1. **左侧栏（Sidebar）**：宽度约 `220px~240px`，底色 `#f6f5f4`，右侧 `1px solid #e6e6e6`。导航项 `6px` 圆角；激活态使用纯白 `#ffffff` 背景 + Level 1 微阴影 + 黑色 `600` 文字 + 蓝色 `#0075de` 计数。
2. **顶部工具栏（Topbar）**：纯白 `#ffffff` + 底部 `1px solid #e6e6e6`。搜索框用 `#f6f5f4` 无框底槽（聚焦时切白底 + `1px #0075de` 边）；主操作按钮「同步并分析」用自信蓝 `#0075de` 全圆角胶囊（`rounded-full`）；次级入口「⌘K 邮件伙伴」用白底 `1px #e6e6e6` 工具按钮（`rounded-[6px]`）。
3. **今日 AI 简报（BriefingCard）**：采用 Notion 经典 **Callout 容器**风格——`#f6f5f4` 柔和底面 + `1px solid #e6e6e6` + `10px~12px` 圆角；引用溯源角标 `[1]` 使用 `#e7f3fd` 浅蓝底 + `#0075de` 粗体数字，点击可直达对应邮件抽屉。
4. **纯白无框邮件列表（Crisp Hairline List）**：
   - 直接铺在纯白 `#ffffff` 画布上，行间用 `1px solid #f0efee` 极淡横线分隔；Hover 切换 `#f6f5f4`，选中切换 `#eef6ff`。
   - **极致清爽的信息密度**：单行默认仅呈现 `6px 语义圆点` + `发件人` + `极淡来源标签` + `一句话核心摘要` + `单行弱化原主题（仅摘要与主题差异大时补充）` + `最多 1 个关键时间胶囊`。
   - 地点、规则来源、标签、分流理由等次要元信息**一律收纳到右侧阅读抽屉**，首页零视觉噪音。
   - 快捷操作（已处理 / 收藏 / 改分类）默认隐藏，仅在 Hover / 键盘聚焦时浮现。
5. **右侧阅读抽屉 & v2.0 Agent 侧边栏**：纯白 `#ffffff` 主体 + `#f6f5f4` 顶底操作栏，输入框保持紧凑 `4px~6px` 圆角，AI 回复中的邮件引用统一复用蓝色角标 `[1]` 样式。
6. **复用统一原语**：前端开发统一复用 `frontend/src/components/ui/*` 与 `ProviderIcon.tsx`，不重复造轮子。

---

## 6. 交互、可访问性与反模式（Do's & Don'ts）

### Do（必须遵守）
- 统一 `150ms` 轻快过渡 + `active:scale-[0.98]` 按压反馈 + `focus-visible:ring-2 focus-visible:ring-[#0075de]/30` 焦点环。
- 所有图标按钮带 `aria-label`，纯装饰图标带 `aria-hidden="true"`。
- 保留完整键盘流快捷键：`⌘K` 邮件伙伴、`j/k` 上下、`Enter` 打开、`e` 已处理、`s` 收藏、`/` 搜索、`r` 同步、`Esc` 关闭。
- 所有外链与按钮保持足够点击热区（移动端不小于 `40×40px`）。

### Don't（严格禁止）
- ❌ **严禁卡片套卡片**、厚重阴影边框堆砌或左侧彩色粗竖条。
- ❌ **严禁引入 `violet` / `purple` 紫色**、`<Sparkles />` 图标、彩虹渐变文字或无意义毛玻璃特效（彻底杜绝廉价 AI 模板味）。
- ❌ **严禁在输入框上使用全圆角胶囊**（输入框始终保持紧凑 `4px~6px` 圆角，与主 CTA 形成有意对比）。
- ❌ **严禁把语义点缀色（红/橙/青/绿）涂成主按钮或大面积背景色块**。
- ❌ **严禁照搬 Notion 官网的暗靛蓝夜空 Hero、贴纸插画或超大营销字号**。
