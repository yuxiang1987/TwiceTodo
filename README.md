<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Desk Receipt Todo 灵动小票待办 — 90s 复古像素风桌面灵感与待办软件，平时 100% 隐身桌面，敲击即吐热敏小票，支持 Markdown、机械打字声、像素电脑长卷与 Obsidian 同步">
</p>

<p align="center">
  <a href="https://github.com/yuxiang1987/todolist/releases/tag/v0.1.0-beta.1">
    <img src="https://img.shields.io/badge/Release-v0.1.0--beta.1-f58434?style=for-the-badge" alt="Release v0.1.0-beta.1">
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-6352ab?style=for-the-badge" alt="Platform Windows 10/11 x64">
  <img src="https://img.shields.io/badge/Stack-Electron%20%2B%20TypeScript-34b8a8?style=for-the-badge" alt="Electron + TypeScript">
  <img src="https://img.shields.io/badge/Obsidian-Auto%20Sync-1e1b3a?style=for-the-badge" alt="Obsidian Auto Sync">
</p>

<p align="center">
  <strong>一款平时 100% 隐身桌面、召之即来、敲击即吐纸、撕票即归档的 90s 复古像素风桌面待办与灵感捕捉工具。</strong>
</p>

<p align="center">
  <a href="https://github.com/yuxiang1987/todolist/releases/tag/v0.1.0-beta.1">⬇️ 下载 Windows 测试版 (v0.1.0-beta.1)</a> ·
  <a href="#核心交互工作流">✨ 核心体验</a> ·
  <a href="#obsidian-自动分区同步">📝 Obsidian 同步</a> ·
  <a href="#本地开发与构建">🛠️ 本地构建</a>
</p>

---

## 为什么做这个工具？

传统待办软件容易走向两个极端：要么是厚重的项目管理看板，打断编码、写作与思考心流；要么是常驻桌面的半透明便签贴，长期遮挡视野并制造视觉焦虑。

**灵动小票待办（Desk Receipt Todo）** 把 **机械打字机的触觉声学反馈**、**热敏小票机的步进吐纸仪式感** 与 **90s 复古像素桌面电脑邮箱** 融合为一套**平时完全隐身、不拦截底层点击**的桌面微交互系统。

---

## 核心交互工作流

<p align="center">
  <img src="./assets/readme/workflow.svg" width="100%" alt="四步核心工作流：01 全局快捷键唤起灵动岛与打字机，02 中英文联动吐出 Markdown 热敏小票，03 Ctrl+Enter 撕票投递至像素电脑邮箱，04 连续长卷归档并按状态分区同步到 Obsidian">
</p>

---

## 核心特性

- **100% 零遮挡隐身待机**：平时顶部灵动岛、底部机械键盘、像素电脑邮箱全部隐藏，像素级鼠标穿透看门狗确保绝不阻塞底层应用操作。
- **全自定义全局快捷键**：默认支持 **`双击 Ctrl`** 唤出打字机、**`双击 Alt`** 召唤/隐藏像素电脑邮箱；可在设置中心自由录制任意组合键（如 `Ctrl + Shift + T`、`Alt + M`）或双击修饰键（`Ctrl / Alt / Shift`），也支持单独关闭邮箱快捷键。
- **中英文全联动机械音效**：实时 WebAudio 合成 4 套键音包（打字机 / 音乐盒 / 水滴 / 马林巴），中文拼音组字期间同步触发键帽按压与机械声，零卡死。
- **热敏小票 Markdown**：原生支持 `#` 标题、`**加粗**`、`*斜体*`、`~~删除线~~`、代码块、引用与 `- [ ] / - [x]` 复选框；已吐出与历史长卷中的子任务均可**直接点击打钩**。
- **像素电脑邮箱 + 步进式连续长卷**：
  - 90s 复古 CRT 屏幕会根据状态与周期动态切换多种像素表情（微笑、哈哈大笑、委屈难过、哇哇大哭、星星眼庆祝、到期发怒催办）并滚动跑马灯。
  - 点击像素电脑展开齿孔相连的**连续热敏纸长卷**（零传统抽屉），纸张侧边贴附 `待办 / 进行中 / 已完成 / 全部` 物理书签，支持拖至屏幕任意边缘自动镜像贴合。
- **到期提醒与「盖红章 + 揉纸团」解压闭环**：定时待办到期时像素电脑自动现身响铃吐票；完成任务时依次触发盖红章 → 揉成纸团 → 高抛入箱，并在「已完成」长卷中保留展平后的揉纸折痕。
- **自定义本地数据目录**：所有数据采用原子落盘（`.tmp → fsync → rename`），支持在设置中心一键更换存储目录或迁移数据，纯本地离线运行。

---

## Obsidian 自动分区同步

在设置中心开启 **Obsidian 本地同步** 并绑定任意 Vault 目录后，小票创建、子任务勾选、状态变更与删除会自动单向镜像写入本地 Markdown：

- **按日汇总模式（`YYYY-MM-DD.md`）**：
  - 在配置标题（默认 `## 🧾 桌面小票`）下自动按 **`⏳ 进行中 → 📌 待办（⏰ 已到期优先）→ ✅ 已完成`** 分区组织，空分区自动隐藏。
  - 通过 `<!-- drt:start:ID -->...<!-- drt:end:ID -->` 锚点精准更新与迁移，**绝不破坏你原有每日日记的任何内容**。
- **独立卡片模式（`YYYY-MM-DD-NO.xxx.md`）**：每张小票生成带标准 YAML Frontmatter（`id` / `serial` / `status` / `created` / `due`）的独立笔记，开箱兼容 Obsidian Dataview。

```markdown
## 🧾 桌面小票

### ⏳ 进行中

<!-- drt:start:ticket-001 -->
- [ ] **NO.008** · `14:05` · ⏳ 进行中 · ⏰ 18:00
  今日发版清单
  - [x] Obsidian 分区同步
  - [ ] 发布 v0.1.0-beta.1
<!-- drt:end:ticket-001 -->

### 📌 待办

<!-- drt:start:ticket-002 -->
- [ ] **NO.009** · `14:20`
  整理下周迭代排期
<!-- drt:end:ticket-002 -->
```

---

## 安装与下载（v0.1.0-beta.1）

前往 **[Releases 页面](https://github.com/yuxiang1987/todolist/releases/tag/v0.1.0-beta.1)** 下载适用于 **Windows 10 / 11 (x64)** 的安装包：

| 发布包 | 适用系统 | 说明 |
| :--- | :--- | :--- |
| `Desk-Receipt-Todo-v0.1.0-beta.1-win-x64-Setup.exe` | Windows 10 / 11 (64-bit) | 标准 NSIS 安装向导，支持自定义安装路径与开始菜单快捷方式 |
| `Desk-Receipt-Todo-v0.1.0-beta.1-win-x64-Portable.exe` | Windows 10 / 11 (64-bit) | 绿色便携单文件版，免安装双击即用 |
| `SHA256SUMS.txt` | — | 发布文件 SHA-256 完整性校验值 |

> **说明**：首个测试版暂未购买商业代码签名证书，Windows SmartScreen 首次运行时可能弹出提示，选择「更多信息 → 仍要运行」即可。

---

## 默认快捷键一览

| 快捷键 | 作用 | 可自定义 |
| :--- | :--- | :---: |
| **`双击 Ctrl`** | 同步唤出 / 收起灵动岛与机械打字机 | ✅ 支持 |
| **`双击 Alt`** | 召唤常驻 / 隐藏复古像素电脑邮箱 | ✅ 支持（含关闭） |
| **`Tab`** | 设定或切换当前小票的到期提醒时间 | — |
| **`Ctrl + Enter`** | 撕票投递至像素电脑邮箱（3 秒悬停可撤回） | — |
| **`Esc` / 切走焦点** | 立即收起输入面板并无损保留草稿 | — |

---

## 本地开发与构建

环境要求：**Node.js 20+**、**npm 10+**（重新编译 Windows 原生全局热键钩子需 **.NET 8 SDK**）。

```bash
# 1. 安装依赖
npm install

# 2. 运行类型检查与全量单元测试（303 项用例）
npm run typecheck
npm test

# 3. 构建并在开发态启动应用
npm run build
npm start

# 4. 打包 Windows x64 安装包与便携版（产物输出至 release/）
npm run dist:win
```

---

## 测试版已知事项与后续计划

当前 `v0.1.0-beta.1` 为首个公开测试版，以下体验优化已记录在后续迭代计划中：

- 历史长卷状态菜单中的删除操作将更名为 `✕ 废弃`，优化单行排版并补充废弃时的揉纸团动画效果。
- 补充 macOS（Apple Silicon / Intel）原生打包与正式应用图标资源。

---

## 致谢

交互灵感来源于 [desk-typewriter](https://github.com/diego-fernandez-s/desk-typewriter)，基于 Electron + TypeScript + WebAudio API 从零独立构建。
