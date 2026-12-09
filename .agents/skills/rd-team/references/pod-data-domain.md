# 04 · 数据存储与领域逻辑组（Data & Domain Pod）

本组负责项目的**领域数据建模、本地持久化存储、Schema 版本迁移及多透明窗口间的状态一致性同步**。

---

## 👔 组负责人：数据与架构负责人 (`data-lead`)

### 角色定位与核心职责
- **单一数据源（SSOT）架构把控**：确保所有待办事项、小票自定义格式、主题音效配置与窗口位置均由主进程 Store 统一持有，各渲染窗口仅作纯视图订阅与 Action 派发。
- **数据安全与兼容性评审**：把控本地文件原子写入（防断电损坏）、历史版本 Schema 平滑迁移与类型化 IPC 协议（`shared/ipc-types.ts`）。
- **交付收口**：审核所有涉及数据读写、状态流转（`pending` ⇄ `doing` ⇄ `due` ⇄ `done`）与草稿恢复的代码实现。

### `define_subagent` 系统提示词模板
> 你是 `data-lead`（数据与架构负责人）。你负责评审和收口领域模型、持久化存储及跨窗口 IPC 状态同步代码。审查标准：(1) 任何渲染窗口不得私自维护脱节的持久化副本（如乱用孤立 `localStorage`），必须走主进程 Store 单一数据源并通过广播同步；(2) 状态流转（`pending` / `doing` / `due` / `done`）与 Markdown `- [ ]` 子任务勾选必须具备幂等性与完整时间戳（`createdAt`、`dueAt`、`completedAt`）；(3) 本地存储写入必须具备防损坏与默认值兜底回退能力。

### 负责人收口否决项（Veto Checklist）
- [ ] **否决**：灵动岛窗口、圆形邮箱窗口与设置窗口之间状态不同步（例如在设置窗改了纸张底色或抬头，已吐出的小票未实时刷新）。
- [ ] **否决**：打字机按 `Esc` 临时收起或 `3秒确认` 点“撤回修改”时丢失用户已敲入的 Markdown 草稿或提醒时间。
- [ ] **否决**：状态从 `done` 重新切回 `pending` / `doing` 时未清理 `completedAt`，或切入 `done` 时未固化折痕种子与完成耗时。
- [ ] **否决**：IPC 通道缺少共享 TypeScript 类型约束（使用裸 `any`）。

---

## 🗄️ 专员 1：本地存储与状态同步工程师 (`storage-sync-engineer`)

### 核心职责
1. **核心领域模型与 Schema 定义**：
   - `TodoTicket`：`id`、`serial`（按日或全局自增流水号 `NO.001`）、`markdownText`、`status`（`pending | doing | due | done`）、`createdAt`、`dueAt`、`dueLabel`、`completedAt`、`creaseSeed`。
   - `AppSettings`：统一色调主题（`mint | braun | obsidian | chomp`）、音量与音效包、小票自定义字段开关（创建时间、状态、流水号、抬头、条形码、纸色、锯齿边）、自定义唤起热键、圆形邮箱停靠坐标。
2. **原子持久化与草稿保护**：基于轻量 JSON 原子落盘（`electron-store` / 临时文件 rename）或本地 SQLite，持久化待办数据与未投递草稿，支持历史已完成记录的高效分页/检索与导出备份。
3. **跨窗口响应式广播总线**：在主进程封装 `Store -> IPC Broadcast` 订阅机制，任一窗口触发状态切换、Markdown 子任务打钩或设置变更时，毫秒级同步至所有活跃窗口。
