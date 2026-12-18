# 灵动小票待办（Desk Receipt Todo） · 全周期项目台账（Project Ledger）

- **机器可读唯一数据源（SSOT）**：[project-ledger.json](./project-ledger.json)
- **台账管理技能与 CLI**：[.agents/skills/project-ledger/SKILL.md](../.agents/skills/project-ledger/SKILL.md)（通过 `ledger.mjs` 自动同步生成本文件，请勿手动改写状态错位）
- **最近更新时间**：`2026-12-17T11:25:53.861Z`
- **当前所处阶段**：**`P5`**
- **全周期总进度**：`[███████████████████░░░░░] 32/40 (80.0%)`（含立项架构基线）
- **研发编码进度（P0~P6）**：`[███████████████████░░░░░] 28/36 (77.8%)`
- **下一推荐执行任务**：**`P5-T03` · 真实安装包 48~72 小时连续后台挂机内测（Dogfooding Beta）**（存在组负责人打回待修复（REWORK）任务，需优先闭环）

---

## 一、阶段验收全景图（Phase Gates Overview）

| 阶段代号 | 阶段名称 | 属性 | 周期排期 | 任务进度 | 阶段状态 | 签字收口负责人 (Gatekeepers) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **PRE** | 立项原型与架构定稿基线 | 立项基线 | Pre-Day 0 | `4/4` | **✅ 已验收** | `chief-coordinator`, `design-lead`, `frontend-lead`, `desktop-lead`, `data-lead`, `qa-release-lead` |
| **P0** | 技术预研与底座期 | ★ PM风控新增 | Day 1–3 | `5/5` | **✅ 已验收** | `desktop-lead`, `data-lead`, `frontend-lead`, `qa-release-lead` |
| **P1** | MVP 期（最小可行产品闭环） | 必含核心阶段 | Day 4–9 | `6/6` | **✅ 已验收** | `design-lead`, `frontend-lead`, `desktop-lead`, `data-lead` |
| **P2** | 增量期（全量拟物特性与仪式扩展） | 必含核心阶段 | Day 10–15 | `6/6` | **✅ 已验收** | `design-lead`, `frontend-lead`, `desktop-lead`, `data-lead`, `qa-release-lead` |
| **P3** | Demo 期（全链路场景演示与校准） | 必含核心阶段 | Day 16–17 | `3/3` | **✅ 已验收** | `chief-coordinator`, `design-lead` |
| **P4** | 优化期（边缘自适应、竞态与性能打磨） | 必含核心阶段 | Day 18–21 | `4/4` | **✅ 已验收** | `design-lead`, `frontend-lead`, `desktop-lead` |
| **P5** | 跨平台打包工程化与真机挂机内测期 | ★ PM风控新增 | Day 22–25 | `2/4` | **📍 当前所处** | `desktop-lead`, `qa-release-lead` |
| **P6** | 验收期（红线终审与 v1.0 签字交付） | 必含核心阶段 | Day 26–28 | `0/3` | **⏳ 待启动** | `chief-coordinator`, `design-lead`, `frontend-lead`, `desktop-lead`, `data-lead`, `qa-release-lead` |
| **P7** | 生态出口扩展期（v1.1 Connectors） | ★ PM风控新增 | v1.1 增量 | `1/3` | **📍 当前所处** | `desktop-lead`, `frontend-lead`, `data-lead` |
| **P8** | 品牌视觉与独立官网期（Brand Identity & Official Website） | ★ PM风控新增 | 未来规划 | `1/2` | **📍 当前所处** | `design-lead`, `frontend-lead`, `qa-release-lead` |

---

## 二、分阶段任务明细台账（All Tasks Breakdown）

### PRE · 立项原型与架构定稿基线（✅ 已验收 · `4/4`）
> **阶段准出红线**：PRD 与 TDD 均经对应职能组 Lead 评审签发 [PASS]，核心设计红线与架构契约冻结。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`PRE-T01`** | 拟物吐票与圆形邮箱连续长卷网页原型 v4 验证 | ★ 是 | - | Pod 01 / Pod 02 | `design-lead`, `frontend-lead` | ✅ 已完成 | `[PASS]` 原型手感、零残纸边与连续长卷无塌陷验证通过。 |
| **`PRE-T02`** | 五大职能组多智能体研发宪章与 rd-team Skill 架构落地 | ★ 是 | `PRE-T01` | Pod 00 | `chief-coordinator` | ✅ 已完成 | `[PASS]` 15 角色拓扑与四步强制收口规范确立。 |
| **`PRE-T03`** | 产品需求文档 PRD v1.0 与技术架构设计文档 TDD v1.1 评审签发 | ★ 是 | `PRE-T02` | Pod 01 ~ Pod 05 | `design-lead`, `frontend-lead`, `desktop-lead`, `data-lead`, `qa-release-lead` | ✅ 已完成 | `[PASS]` 完成 REWORK 修订后全票 PASS。 |
| **`PRE-T04`** | 技术依赖 DAG 判研与 7 阶段 28 天全周期项目计划制定 | ★ 是 | `PRE-T03` | Pod 00 / Pod 05 | `chief-coordinator` | ✅ 已完成 | `[PASS]` 7 阶段 28 工作日排期与关键路径基线锁定。 |

### P0 · 技术预研与底座期（✅ 已验收 · `5/5`）
> **阶段准出红线**：store.spec.ts 与 hotkey-fsm.spec.ts 单测 100% 通过；灰盒五透明窗空白区 100% 鼠标穿透无死锁，跨窗中文输入法候选框置顶零丢焦。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P0-T01`** | 搭建工程脚手架、Strict TypeScript 与 esbuild 多入口毫秒级构建链 | ★ 是 | `PRE-T04` | Pod 05（协同 Pod 03 / Pod 04） | `qa-release-lead`, `desktop-lead` | ✅ 已完成 | `[PASS]` P0-T01 工程脚手架、Strict TypeScript、esbuild 多入口构建链(71.0ms)、Electron安全基线与5窗口严格CSP、Vitest冒烟单测(5/5)全绿，qa-release-lead 与 desktop-lead 独立复核均签发 PASS。 |
| **`P0-T02`** | 落地共享领域契约、泛型 Preload IPC 桥与 SSOT 单飞原子存储引擎 | ★ 是 | `P0-T01` | Pod 04 | `data-lead`, `qa-release-lead` | ✅ 已完成 | `[PASS]` typecheck(strict+exactOptionalPropertyTypes+noUncheckedIndexedAccess) 0 错；esbuild 全量构建 66.2ms 通过（main/preload CJS + 5 窗口产物齐全）；vitest 16/16 全绿（smoke 5/5 + store 11/11，覆盖50次并发零丢失、Windows EPERM/EACCES/EBUSY 4次退避与copyFile兜底、损坏JSON .corrupt.<ts>.bak隔离自愈、字段消毒、done幂等与退回清理、3s撤回无损复用reuseSerial、Preload三套白名单防泄漏）；data-lead 与 qa-release-lead 双负责人独立复核均签发 PASS。 |
| **`P0-T03`** | 五透明置顶窗口编排与 HitGuard 像素级鼠标穿透看门狗 Spike | ★ 是 | `P0-T01`, `P0-T02` | Pod 03 | `desktop-lead` | ✅ 已完成 | `[PASS]` typecheck(strict+exactOptionalPropertyTypes+noUncheckedIndexedAccess) 0 错；esbuild 全量构建 68.0ms 通过；vitest 30/30 全绿（smoke 5/5 + hit-guard 6/6 + windows 8/8 + store 11/11）；首轮 desktop-lead 评审检出 2 项跨进程竞态 BLOCKER（notifyCollapsed 迟到 IPC 误隐藏、HitGuard 重唤起状态漂移）及 3 项加固项，返工修复并补齐回归单测后 desktop-lead 复审签发 PASS。 |
| **`P0-T04`** | 跨窗中文 IME 候选框焦点保持与无焦点打字机按键转发 Spike | ★ 是 | `P0-T03` | Pod 02 × Pod 03 | `frontend-lead`, `desktop-lead` | ✅ 已完成 | `[PASS]` 双窗跨窗 IME 焦点保持、双态 #imeInput 锚点、主进程失焦自动补焦与虚拟键转发 Spike 落地；frontend-lead 复审 PASS、desktop-lead PASS；typecheck/build/test(55/55) 全绿。 |
| **`P0-T05`** | 跨平台原生双击修饰键钩子 drt-hook 与防误触状态机实现 | 并行 | `P0-T01` | Pod 03 | `desktop-lead`, `qa-release-lead` | ✅ 已完成 | `[PASS]` 完成跨平台原生双击修饰键钩子 drt-hook(Win C# WH_KEYBOARD_LL+WH_MOUSE_LL / macOS Swift AXIsProcessTrusted+CGEventTap)、ModifierDoubleTapDetector 防误触 FSM 与 HotkeyBridge 权限降级/崩溃自愈桥接；首轮 desktop-lead 检出 2 项 BLOCKER（macOS CapsLock 锁定态单边 kd 锁死 FSM、Win32 消息队列启动期 WM_QUIT 竞态）及防御性 NIT 均已返工修复并补齐单测，二轮复核 desktop-lead 与 qa-release-lead 全票 PASS；typecheck/build/test(76/76) 全绿。 |

### P1 · MVP 期（最小可行产品闭环）（✅ 已验收 · `6/6`）
> **阶段准出红线**：待机 100% 隐身无 22px 残纸头、无侧边抽屉；232px 长卷与 238px 出纸缝中心线 0px 对齐且无高度塌陷。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P1-T01`** | 落地默认 mint 薄荷搪瓷工业色板与三大核心部件拟物 DOM/CSS 基线 | ★ 是 | `P0-T03` | Pod 01 | `design-lead` | ✅ 已完成 | `[PASS]` 完成默认 mint 薄荷搪瓷色板(tokens.css)与灵动岛(328×48/302px槽>264px票/三归零)、无纸打字机(584px 5行41键)、58px圆形邮箱(248px出纸轴/238px内缝>232px长卷/0px同轴对齐)拟物DOM与CSS基线及11条几何契约测试；首轮 design-lead 检出2项 mailbox.css 鼠标穿透红线 BLOCKER 与1项黄铜光环硬编码 NIT，返工修复并补齐回归断言后二轮复审 PASS；typecheck/build/test(87/87)全绿。 |
| **`P1-T02`** | 灵动岛慢吐小票视口（零残纸边）与中英物理键位 e.code 全联动 | ★ 是 | `P0-T04`, `P1-T01` | Pod 02 | `frontend-lead`, `design-lead` | ✅ 已完成 | `[PASS]` 完成灵动岛零残纸边慢吐小票视口、实时时钟与160ms击键律动音柱、中英物理键位e.code全联动与IME选词零误触、120ms防抖draft:save及Esc/双击Ctrl零丢字恢复闭环、双窗主题热同步；typecheck/build/test(95/95)全绿，frontend-lead复审与design-lead双签PASS |
| **`P1-T03`** | WebAudio 零采样音频母线、默认老式打字机音色与 5 大基础机械音 | 并行 | `P0-T01` | Pod 01 | `design-lead` | ✅ 已完成 | `[PASS]` typecheck 0 errors; build 67.9ms (0 audio assets); vitest 8/8 files 102/102 tests passed (sound.spec.ts 7/7 verifying muted/0% zero-node short-circuit, safe exponential ramps, osc stop/onended release, <5ms latency, exact PRD 5.3 recipes); island single-source hook synced; design-lead PASS. |
| **`P1-T04`** | Ctrl+Enter 撕票退场、stagingQueue 3.0s 悬停确认队列与撤回闭环 | ★ 是 | `P0-T02`, `P1-T02`, `P1-T03` | Pod 02 × Pod 04 | `frontend-lead`, `data-lead` | ✅ 已完成 | `[PASS]` 完成 Ctrl+Enter 空票 240ms 轻晃防呆与非空撕票退场、主进程 ReceiptStore SSOT 与 IPC 全量接线、圆形邮箱旁 14px 3.0s 悬停确认队列（移入暂停/移出续算/撤回修改复用 reuseSerial/330ms 吸入+420ms 果冻回弹）及 1200ms/400ms 防竞态自动隐身闭环；frontend-lead 与 data-lead 双审 PASS；typecheck/build/test(9 files, 109 tests) 100% 通过。 |
| **`P1-T05`** | 58px 圆形邮箱召唤与 44ms/34px 步进式齿孔相连连续长卷（零抽屉） | ★ 是 | `P0-T05`, `P1-T04` | Pod 02 | `frontend-lead`, `design-lead` | ✅ 已完成 | `[PASS]` 完成 P1-T05：新建 receipt-view.ts（零 innerHTML 纯 DOM 连续长卷 + N-1 齿孔骑缝线 + 右上角状态切换与末节 92px 净空）、roll-controller.ts（44ms/34px 棘轮步进 + translateY 位移 + animGen 防竞态 + sfx.stepTick）、扩展 mailbox/index.ts（6px 拖拽防误触 + hitGuard 拖拽锁与实体矩形动态同步）与 main/index.ts（HotkeyBridge 双击 Alt 联动 + ticket:update-status / mailbox:set-roll-tab / mailbox:set-roll-open 跨进程防误隐闭环）；一审 frontend-lead 捕获主进程 isRollOpen 未同步缺陷并返工修复二审 PASS，design-lead 独立评审 PASS；npm run typecheck / npm run build / npm test（10 文件 / 124 用例）100% 绿灯。 |
| **`P1-T06`** | 系统托盘（System Tray / Menu Bar）兜底菜单与安全刷盘退出 | 并行 | `P0-T02`, `P0-T03` | Pod 03 | `desktop-lead` | ✅ 已完成 | `[PASS]` 完成系统托盘兜底菜单(src/main/tray.ts)、WindowManager设置窗显隐、主进程幂等安全刷盘退出接线及9组单测；typecheck/build/133项单测全绿，desktop-lead 7项红线评审PASS |

### P2 · 增量期（全量拟物特性与仪式扩展）（✅ 已验收 · `6/6`）
> **阶段准出红线**：PRD 第 3~5 章全量功能 100% 合入；通过 XSS 与 $& 宏注入测试；4 套主题热切换时四大部件 100% 同色调同步。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P2-T01`** | 零依赖安全 Receipt-Flavored Markdown 引擎与子任务就地勾选持久化 | ★ 是 | `P1-T05` | Pod 02 | `frontend-lead`, `qa-release-lead` | ✅ 已完成 | `[PASS]` 零依赖 Escape-First Receipt-Flavored Markdown 引擎、热敏样式、长卷/悬停卡/灵动岛接线、主进程围栏防护与 ticket:toggle-task-line IPC 全部落地；typecheck (0 errors)、build (72.6ms)、vitest (12 files / 143 tests, 含 markdown.spec.ts 10/10) 100% 通过，frontend-lead 与 qa-release-lead 双签 PASS。 |
| **`P2-T02`** | 连续长卷 48px 物理分类书签 Tab 与原地盖红章状态流转过渡 | ★ 是 | `P2-T01` | Pod 02 | `frontend-lead`, `design-lead` | ✅ 已完成 | `[PASS]` 完成 48px 物理书签 Tab 切换归零重吐、warm/pure/mint 三套纸张底色无缝联动与 520ms 原地盖红章流转（含 B1/B2 竞态复审修复与 1px 书签接缝封堵）；frontend-lead 与 design-lead 双签 PASS；typecheck/build/test (13 files, 156 tests) 100% 通过 |
| **`P2-T03`** | 高精度到期调度器 DueScheduler、休眠补偿与小票内联 Tab 时间预设条 | 并行 | `P1-T04` | Pod 03 × Pod 04 | `desktop-lead`, `data-lead` | ✅ 已完成 | `[PASS]` 落地 DueScheduler（单最近定时器、0x7fffffff 防溢出钳位、!dueNotified 幂等过滤、powerMonitor resume/unlock-screen 休眠唤醒批量合并）、Store 原子 markTicketsDue & createDemoDueTicket、MainAppController 全链路接线与 demo:trigger-due、灵动岛内联 Tab/Alt+T 时间预设条纯键盘闭环；typecheck/build/test 全量绿灯（14 文件 167/167 通过），desktop-lead 与 data-lead 双签 PASS。 |
| **`P2-T04`** | fx 特效窗跨窗飞票与「盖红章 → 停 600ms → WebGL2 揉纸团 → 抛投入箱 → 折痕历史」 | ★ 是 | `P2-T02`, `P2-T03` | Pod 01 × Pod 02 | `design-lead`, `frontend-lead` | ✅ 已完成 | `[PASS]` 双模揉纸团引擎(WebGL2 Ridged-FBM/36顶点polygon降级)、fx永久穿透跨窗飞票队列与懒加载缓冲、到期摇晃响铃吐票与四步完成解压仪式、已完成长卷折痕与耗时注脚全部落地；design-lead与frontend-lead复审PASS；typecheck/build/15套181项单测100%绿灯 |
| **`P2-T05`** | 扩展全套 4 工业主题色板（含博朗/黑金/潮玩搪胶）与 4 键音包 + 混响合成器 | 并行 | `P1-T01`, `P1-T03` | Pod 01 | `design-lead` | ✅ 已完成 | `[PASS]` 完成 4 套统一工业主题色板(mint/braun/obsidian/chomp)与材质差异化Token、WebAudio 4键音包+2.0s立体声Convolver混响+H-E-Y试听琶音+事件音效校准；design-lead PASS，typecheck/build/188项单测100%通过，外部音频0KB。 |
| **`P2-T06`** | 屏幕正中央 640px 双栏设置中心弹窗与 0ms 所见即所得预览票 | ★ 是 | `P2-T01`, `P2-T04`, `P2-T05` | Pod 02 × Pod 04 | `frontend-lead`, `design-lead`, `data-lead` | ✅ 已完成 | `[PASS]` 落地640px居中双栏设置中心与0ms预览票、主进程settings:update通道与openSettings互斥收起保草稿，修复blur->click在途flush竞态；三组Lead复审全PASS；typecheck/build/test(16文件203用例)100%通过 |

### P3 · Demo 期（全链路场景演示与校准）（✅ 已验收 · `3/3`）
> **阶段准出红线**：完成端到端实机演示，产出冻结版《Demo 体验校准与优化锁定清单》，严控后期需求蔓延。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P3-T01`** | 构建五大核心用户旅程（A~E）实机演示剧本与演示种子数据集 | ★ 是 | `P2-T06` | Pod 00 × Pod 05 | `chief-coordinator`, `qa-release-lead` | ✅ 已完成 | `[PASS]` 交付五大核心用户旅程(A~E)实机演示剧本docs/DEMO_RUNBOOK.md、确定性原子注入种子脚本scripts/seed-demo.mjs及端到端冒烟单测tests/unit/demo-seed.spec.ts；qa-release-lead与chief-coordinator联合签发PASS；seed-dry-run/typecheck/build/test(17文件206用例)100%绿灯 |
| **`P3-T02`** | 拟物声画节奏与主观手感盲测校准走查 | ★ 是 | `P3-T01` | Pod 01 | `design-lead` | ✅ 已完成 | `[PASS]` Pod 01 双专员完成源码级声学/动效/WCAG 2.1定量校准并补全 docs/DEMO_RUNBOOK.md §4（9项Must-Fix+9项Polish+Keep分级）；design-lead 抽算复核 PASS；typecheck/206单测/build 100%绿灯，src/零越界改动。 |
| **`P3-T03`** | 冻结《Demo 体验校准与优化期锁定清单》 | ★ 是 | `P3-T02` | Pod 00 | `chief-coordinator`, `design-lead` | ✅ 已完成 | `[PASS]` 冻结 docs/DEMO_RUNBOOK.md §5《Demo 体验校准与优化期锁定清单》：锁定 9 项 Must-Fix (MF-01~09)、9 项 Polish (PL-01~09)、7 组 Keep 基线 (KP-01~07) 与 8 项 v1.1 Backlog (BL-01~08)，18 项校准项唯一主归属 P4-T04 且全量可量化；design-lead 独立复核与 chief-coordinator 终审双签 PASS；npm run typecheck / vitest (17文件206用例) / npm run build 100% 绿灯，src/与tests/零越界改动。 |

### P4 · 优化期（边缘自适应、竞态与性能打磨）（✅ 已验收 · `4/4`）
> **阶段准出红线**：PRD 6.1 节 E-01~E-07 七大异常边界 100% 实测通过；动画稳定 60fps，待机 CPU < 0.2%。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P4-T01`** | 圆图标 >=6px 防吞点击拖拽、跨屏比例持久化与左/下边缘自适应镜像 | ★ 是 | `P3-T03` | Pod 02 × Pod 03 | `frontend-lead`, `desktop-lead`, `design-lead` | ✅ 已完成 | `[PASS]` 完成 >=6px 防吞点击与抓取偏移保持拖拽、主进程全链路 win.setBounds 跨异构 DPI 重锚定与离线主屏按比例回退、四象限 .align-left/.spit-up 全量镜像（0px 轴纸对齐与向上棘轮步进）。typecheck/build/test 100% 绿灯（18 test files, 223 tests passed），三组负责人全票 PASS。 |
| **`P4-T02`** | 高频极端连击防竞态与超长票面/末节菜单防裁切加固 | ★ 是 | `P3-T03` | Pod 02 | `frontend-lead` | ✅ 已完成 | `[PASS]` E-02~E-05 加固闭环完成：灵动岛 65vh 上限+平滑滚底+IME 锚点视口夹紧+submitGen 防竞态；长卷步进 overflow 状态机+任意节/末节 .menu-open 92px 净空与滚动微调；多卡并发防提前隐身；高频连击/隐藏/beforeunload 零僵尸定时器。typecheck/build/19 files 233 tests 全绿。 |
| **`P4-T03`** | WebGL2 资源即时回收、百条长卷 60fps 滚动与待机零功耗优化 | ★ 是 | `P4-T01`, `P4-T02` | Pod 01 × Pod 02 | `frontend-lead`, `design-lead` | ✅ 已完成 | `[PASS]` WebGL2 显存/槽位解绑与 WEBGL_lose_context 即时回收+rAF AbortSignal 取消、SoundEngine 空闲自动 suspend 与静音零功耗、200+ 长卷 DocumentFragment 批量挂载与 contain: layout style + .roll-seg.menu-open 层叠抬升、island/mailbox/fx 待机零定时器与 rAF 收口全部落地；typecheck/build/vitest (20/20 files, 242/242 tests) 全绿，design-lead REWORK 复审与 frontend-lead 复核均 PASS |
| **`P4-T04`** | 闭环 P3 Demo 锁定的全部声学参数与视觉细节微调项 | 并行 | `P3-T03` | Pod 01 | `design-lead` | ✅ 已完成 | `[PASS]` 100% 闭环 docs/DEMO_RUNBOOK.md §5 锁定的 9 项 Must-Fix(MF-01~09) 与 9 项 Polish(PL-01~09)，核准统一语义 Token --modal-accent-fg 达成四套主题 WCAG 2.1 AA；KP-01~07 基线零回退；npm run typecheck / build / npm test (20 files, 253 tests) 100% 绿灯。 |

### P5 · 跨平台打包工程化与真机挂机内测期（📍 当前所处 · `2/4`）
> **阶段准出红线**：双端安装包独立启动零报错；连续 48h 挂机（含休眠唤醒、多屏拔插、无权限降级）零穿透死锁、零崩溃丢数据，产出 v1.0.0-rc1。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P5-T01`** | 原生钩子二进制预检门禁 verify-native-hook.mjs 与双端 electron-builder 打包流水线 | ★ 是 | `P0-T05`, `P4-T03`, `P4-T04` | Pod 05 | `qa-release-lead`, `desktop-lead` | ✅ 已完成 | `[PASS]` 完成 scripts/verify-native-hook.mjs 硬门禁（Win PE MZ / macOS Mach-O & +x / >=1024B）、electron-builder.yml 双端配置（Win NSIS perMachine:false + Portable、macOS LSUIElement:true + Universal DMG、严格白名单与 extraResources 对齐 resolveHookHelperPath）及 package.json 打包流水线；typecheck/build/21文件265单测(含12项门禁单测)全绿；缺失钩子实测 exit 1，临时 PE 桩实测 electron-builder --win --x64 --dir 验证 resources/drt-hook.exe 与 app.asar(36项零违规)后已清理。注：宿主未安装 .NET SDK，真实 dotnet publish 将在 P5-T02/P5-T03 真机环境补验。 |
| **`P5-T02`** | 无权限环境降级引导、杀软兼容性与开机静默自启实测 | ★ 是 | `P5-T01` | Pod 03 | `desktop-lead` | ✅ 已完成 | `[PASS]` 完成 HotkeyBridge 降级原因追踪与杀软拦截(ENOENT/EACCES/EPERM)1s内平滑降级、macOS辅助功能安全降级与activate自动重检拉起、跨平台静默自启零弹窗闭环、托盘与设置中心降级横幅联动及最小白名单IPC；desktop-lead红线评审PASS；typecheck/build/22测试文件272用例100%全绿。 |
| **`P5-T03`** | 真实安装包 48~72 小时连续后台挂机内测（Dogfooding Beta） | ★ 是 | `P5-T02` | Pod 03 × Pod 05 | `qa-release-lead`, `desktop-lead` | ⚠️ 待返工(REWORK) | `[REWORK]` 2026-12-17 双负责人只读联合评审：v1.1.0 本地门禁全绿（typecheck 0错、build 122.9ms、test 28文件325用例、verify:native 10571094B 0x4D5A），安全隔离与设计红线静态通过，存储JSON零损坏零残留；但真机当前运行实例仍为 v1.0.0（app.asar 与 v1.1.0 不一致），v1.1.0 尚未安装启动（已挂机 0h/48h），T+0h~T+48h 与 S-01~S-05 全部 PENDING；新增 P2 缺陷 BUG-P5-016~018 转交 P5-T04。待安装启动 TwiceTodo-v1.1.0-win-x64-Setup.exe 并补齐 >=48h 真机采数与五大专项实测后复审。 |
| **`P5-T04`** | 挂机环境级缺陷清零与候选发布包 v1.0.0-rc1 冻结 | ★ 是 | `P5-T03` | Pod 05 | `qa-release-lead` | ⬜ 待开始 | - |

### P6 · 验收期（红线终审与 v1.0 签字交付）（⏳ 待启动 · `0/3`）
> **阶段准出红线**：自动化测试 100% 绿灯；五大组 *-lead 全票签发 [PASS]，正式打标交付 v1.0.0。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P6-T01`** | Playwright 几何防塌陷红线 E2E（geometry-redlines.spec.ts）与全量单测门禁 | ★ 是 | `P5-T04` | Pod 05 | `qa-release-lead`, `frontend-lead` | ⬜ 待开始 | - |
| **`P6-T02`** | 五大职能组负责人对照 PRD 六大一票否决红线联合实机终审 | ★ 是 | `P6-T01` | Pod 01 ~ Pod 05 | `design-lead`, `frontend-lead`, `desktop-lead`, `data-lead`, `qa-release-lead` | ⬜ 待开始 | - |
| **`P6-T03`** | 签发 v1.0.0 正式版 Release Tag 与交付物归档 | ★ 是 | `P6-T02` | Pod 00 × Pod 05 | `chief-coordinator`, `qa-release-lead` | ⬜ 待开始 | - |

### P7 · 生态出口扩展期（v1.1 Connectors）（📍 当前所处 · `1/3`）
> **阶段准出红线**：三项出口功能单测 100% 通过、弱网/目录离线零崩溃不阻塞主心流，经对应 Lead 签发 [PASS]。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P7-T01`** | Obsidian 本地 Markdown 单向镜像同步（每日日记追加 / 独立卡片） | 并行 | `P5-T02` | Pod 04 × Pod 02 | `desktop-lead`, `frontend-lead` | ✅ 已完成 | `[PASS]` 完成 Obsidian 本地 Markdown 单向镜像同步（每日日记锚点无损更新 / 独立卡片 Dataview YAML）、三重安全防线阻断渲染进程任意路径注入、投递/改状态/打钩非阻塞自动同步与 90s 通用设置卡片；typecheck/build(80.7ms)/vitest(24 文件 301 用例) 100% 绿灯，desktop-lead 与 frontend-lead 双签 PASS。 |
| **`P7-T02`** | 导出历史待办为 90s 复古像素小票卡片（单票存图/复制 + 今日结账单） | 并行 | `P7-T01` | Pod 01 × Pod 02 | `frontend-lead`, `design-lead` | ⬜ 待开始 | - |
| **`P7-T03`** | 飞书自定义机器人 Webhook 轻量推送（小票推送 + 到期提醒推手机） | 并行 | `P7-T01` | Pod 03 × Pod 04 | `desktop-lead`, `data-lead` | ⬜ 待开始 | - |

### P8 · 品牌视觉与独立官网期（Brand Identity & Official Website）（📍 当前所处 · `1/2`）
> **阶段准出红线**：正式图标打入双端安装包零默认图标告警；独立官网正式上线可访问、支持多端适配与最新 Release 下载，经 design-lead 与 frontend-lead 签发 [PASS]。

| 任务 ID | 任务名称 | 关键路径 | 前置依赖 | 主责组 | 收口 Lead | 当前状态 | 验收记录 |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`P8-T01`** | 产品正式命名与全套应用图标设计（.ico / .icns / 托盘图标） | 并行 | `P5-T01` | Pod 01 × Pod 05 | `design-lead`, `qa-release-lead` | ✅ 已完成 | `[PASS]` 定稿品牌识别规范（docs/BRAND_IDENTITY.md，保持 appId com.deskreceipttodo.app 与 userData 零断联），由 Nano Banana 统一生图并通过 scripts/convert-brand-icons.py 确定性产出 icon-1024/512.png、7尺寸合法 icon.ico（00000100）、多分辨率合法 icon.icns（icns+icp4..ic10）、1200x630 og-share.png 与纯黑透明 32x32 assets/trayTemplate.png；补齐 package.json author 与 electron-builder.yml 图标/extraResources 且保留 !build/** 白名单，实测 electron-builder --win --x64 --dir 0条 author/icon 警告（彻底闭环 BUG-P5-002/003）；typecheck/build/vitest（25文件 311用例）100% 绿灯，design-lead 与 qa-release-lead（Gemini 4 Carbon）双签 PASS。 |
| **`P8-T02`** | 独立产品官网设计与开发部署 | 并行 | `P8-T01` | Pod 01 × Pod 02 | `design-lead`, `frontend-lead` | ⬜ 待开始 | - |

---

## 三、最近台账变更审计日志（Audit Trail）

- `2026-12-17T11:25:53.861Z` **[REWORK_TASK]** (`desktop-lead, qa-release-lead`): 任务 P5-T03 评审结论 [REWORK]：2026-12-17 双负责人只读联合评审：v1.1.0 本地门禁全绿（typecheck 0错、build 122.9ms、test 28文件325用例、verify:native 10571094B 0x4D5A），安全隔离与设计红线静态通过，存储JSON零损坏零残留；但真机当前运行实例仍为 v1.0.0（app.asar 与 v1.1.0 不一致），v1.1.0 尚未安装启动（已挂机 0h/48h），T+0h~T+48h 与 S-01~S-05 全部 PENDING；新增 P2 缺陷 BUG-P5-016~018 转交 P5-T04。待安装启动 TwiceTodo-v1.1.0-win-x64-Setup.exe 并补齐 >=48h 真机采数与五大专项实测后复审。
- `2026-12-11T00:42:31.675Z` **[ACCEPT_TASK]** (`design-lead, qa-release-lead`): 任务 P8-T01 评审结论 [PASS]：定稿品牌识别规范（docs/BRAND_IDENTITY.md，保持 appId com.deskreceipttodo.app 与 userData 零断联），由 Nano Banana 统一生图并通过 scripts/convert-brand-icons.py 确定性产出 icon-1024/512.png、7尺寸合法 icon.ico（00000100）、多分辨率合法 icon.icns（icns+icp4..ic10）、1200x630 og-share.png 与纯黑透明 32x32 assets/trayTemplate.png；补齐 package.json author 与 electron-builder.yml 图标/extraResources 且保留 !build/** 白名单，实测 electron-builder --win --x64 --dir 0条 author/icon 警告（彻底闭环 BUG-P5-002/003）；typecheck/build/vitest（25文件 311用例）100% 绿灯，design-lead 与 qa-release-lead（Gemini 4 Carbon）双签 PASS。
- `2026-12-11T00:34:46.369Z` **[START_TASK]** (`Pod 01 x Pod 05`): 启动任务 P8-T01（产品正式命名与全套应用图标设计（.ico / .icns / 托盘图标））。
- `2026-12-11T01:15:00+08:00` **[PLAN_UPDATED]** (`chief-coordinator`): 新增未来规划阶段 P8（品牌视觉与独立官网期），登记 P8-T01（产品正式命名与全套应用图标设计）与 P8-T02（独立产品官网设计与开发部署）两项任务。
- `2026-12-10T15:39:17.442Z` **[ACCEPT_TASK]** (`desktop-lead, frontend-lead`): 任务 P7-T01 评审结论 [PASS]：完成 Obsidian 本地 Markdown 单向镜像同步（每日日记锚点无损更新 / 独立卡片 Dataview YAML）、三重安全防线阻断渲染进程任意路径注入、投递/改状态/打钩非阻塞自动同步与 90s 通用设置卡片；typecheck/build(80.7ms)/vitest(24 文件 301 用例) 100% 绿灯，desktop-lead 与 frontend-lead 双签 PASS。
- `2026-12-10T15:27:09.518Z` **[START_TASK]** (`chief-coordinator`): 启动任务 P7-T01（Obsidian 本地 Markdown 单向镜像同步（每日日记追加 / 独立卡片））。
- `2026-12-10T09:03:34.581Z` **[START_TASK]** (`Pod 03 x Pod 05 (test-verification-engineer, window-clickthrough-engineer)`): 启动任务 P5-T03（真实安装包 48~72 小时连续后台挂机内测（Dogfooding Beta））。
- `2026-12-10T08:58:37.928Z` **[ACCEPT_TASK]** (`desktop-lead`): 任务 P5-T02 评审结论 [PASS]：完成 HotkeyBridge 降级原因追踪与杀软拦截(ENOENT/EACCES/EPERM)1s内平滑降级、macOS辅助功能安全降级与activate自动重检拉起、跨平台静默自启零弹窗闭环、托盘与设置中心降级横幅联动及最小白名单IPC；desktop-lead红线评审PASS；typecheck/build/22测试文件272用例100%全绿。
- `2026-12-10T08:49:47.148Z` **[START_TASK]** (`chief-coordinator`): 启动任务 P5-T02（无权限环境降级引导、杀软兼容性与开机静默自启实测）。
- `2026-12-10T08:45:31.320Z` **[ACCEPT_TASK]** (`qa-release-lead, desktop-lead`): 任务 P5-T01 评审结论 [PASS]：完成 scripts/verify-native-hook.mjs 硬门禁（Win PE MZ / macOS Mach-O & +x / >=1024B）、electron-builder.yml 双端配置（Win NSIS perMachine:false + Portable、macOS LSUIElement:true + Universal DMG、严格白名单与 extraResources 对齐 resolveHookHelperPath）及 package.json 打包流水线；typecheck/build/21文件265单测(含12项门禁单测)全绿；缺失钩子实测 exit 1，临时 PE 桩实测 electron-builder --win --x64 --dir 验证 resources/drt-hook.exe 与 app.asar(36项零违规)后已清理。注：宿主未安装 .NET SDK，真实 dotnet publish 将在 P5-T02/P5-T03 真机环境补验。
- `2026-12-10T08:40:15.987Z` **[START_TASK]** (`Pod 05 / build-packaging-engineer`): 启动任务 P5-T01（原生钩子二进制预检门禁 verify-native-hook.mjs 与双端 electron-builder 打包流水线）。
- `2026-12-10T08:34:24.707Z` **[ACCEPT_TASK]** (`design-lead`): 任务 P4-T04 评审结论 [PASS]：100% 闭环 docs/DEMO_RUNBOOK.md §5 锁定的 9 项 Must-Fix(MF-01~09) 与 9 项 Polish(PL-01~09)，核准统一语义 Token --modal-accent-fg 达成四套主题 WCAG 2.1 AA；KP-01~07 基线零回退；npm run typecheck / build / npm test (20 files, 253 tests) 100% 绿灯。
- `2026-12-10T08:25:23.112Z` **[START_TASK]** (`Pod 01 (skeuomorphic-ui-designer, motion-audio-designer)`): 启动任务 P4-T04（闭环 P3 Demo 锁定的全部声学参数与视觉细节微调项）。
- `2026-12-10T08:21:13.312Z` **[ACCEPT_TASK]** (`frontend-lead, design-lead`): 任务 P4-T03 评审结论 [PASS]：WebGL2 显存/槽位解绑与 WEBGL_lose_context 即时回收+rAF AbortSignal 取消、SoundEngine 空闲自动 suspend 与静音零功耗、200+ 长卷 DocumentFragment 批量挂载与 contain: layout style + .roll-seg.menu-open 层叠抬升、island/mailbox/fx 待机零定时器与 rAF 收口全部落地；typecheck/build/vitest (20/20 files, 242/242 tests) 全绿，design-lead REWORK 复审与 frontend-lead 复核均 PASS
- `2026-12-10T08:19:38.998Z` **[REWORK_TASK]** (`design-lead`): 任务 P4-T03 评审结论 [REWORK]：BLOCKING: .roll-seg contain: layout style 创建独立层叠上下文导致短小票 .seg-status-menu 被后续兄弟节点遮挡，需按方案 A 为展开态 .roll-seg 抬升 z-index: 30 后复审
