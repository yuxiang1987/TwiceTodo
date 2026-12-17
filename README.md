<p align="center">
  <img src="./build/icons/icon-512.png" width="128" height="128" alt="TwiceTodo（双击待办）Logo">
</p>

<h1 align="center">TwiceTodo · 双击待办</h1>

<p align="center">
  <strong>不用打开软件，双击 <code>Alt</code> 即刻记待办。</strong><br>
  平时 100% 隐身桌面零遮挡 · 黑曜石液态流光单灵动岛 · 敲字即吐 Markdown 小票 · 灵感闪念同岛双类型 · 每周循环提醒 · 霞鹜文楷全端离线字体 · Obsidian 自动同步
</p>

<p align="center">
  <a href="https://github.com/yuxiang1987/TwiceTodo/releases/tag/v1.1.0">
    <img src="https://img.shields.io/badge/Release-v1.1.0%20Stable-ff5b2e?style=for-the-badge" alt="Release v1.1.0 Stable">
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0ea5e9?style=for-the-badge" alt="Platform Windows 10/11 x64">
  <img src="https://img.shields.io/badge/Stack-Electron%20%2B%20TypeScript-1e293b?style=for-the-badge" alt="Electron + TypeScript">
  <img src="https://img.shields.io/badge/Font-LXGW%20WenKai%20Offline-10b981?style=for-the-badge" alt="LXGW WenKai">
  <img src="https://img.shields.io/badge/Obsidian-Auto%20Sync-7c3aed?style=for-the-badge" alt="Obsidian Auto Sync">
</p>

<p align="center">
  <a href="https://twicetodo.vercel.app">🌐 官方主页与宣传片</a> ·
  <a href="https://github.com/yuxiang1987/TwiceTodo/releases/tag/v1.1.0">⬇️ 下载 Windows 正式版 (v1.1.0)</a> ·
  <a href="#核心亮点">✨ 核心亮点</a> ·
  <a href="#obsidian-本地自动同步">📝 Obsidian 同步</a> ·
  <a href="#快捷键一览">⌨️ 快捷键</a> ·
  <a href="#本地开发与构建">🛠️ 本地构建</a>
</p>

---

## 为什么做 TwiceTodo？

传统待办工具常陷入两个极端：要么是厚重的项目管理软件，每次记一条灵感都要切窗口、打断心流；要么是常驻桌面的便签贴，长期遮挡视线制造视觉焦虑。

**TwiceTodo（双击待办）** 采用 **VisionOS 黑曜石液态流光单灵动岛** 架构——平时 **100% 隐身桌面零遮挡**，在任何软件、任何页面里只要轻轻**双击 `Alt`**，一颗 `46×46` 发光小圆球即刻优雅舒展成灵动岛；直接敲字、吐出暗夜磨砂 Markdown 小票、设定单次或每周循环提醒、`Ctrl + Enter` 投递归档并自动隐身，全程不离开键盘。

---

## 核心亮点

- **平时 100% 隐身桌面 · 零遮挡**：待机时灵动岛完全隐藏且绝不拦截底层鼠标点击，未完成待办数安静停留在系统托盘。
- **双击 `Alt` 零秒直达 + 440ms 对称圆球出入场**：
  - 原生 Win32 低级键盘钩子（`drt-hook.exe`），免疫中文输入法虚拟键与切窗/打字粘连误吞，在设置中也可录制任意双击键。
  - `双击 Alt` 唤出时从 `46×46` 小圆球弹性舒展为灵动岛；保存或 `Esc` 收起后停留 `5s`（可调），再 100% 镜像对称缩回小圆球轻盈上浮消失。
- **三态合一单灵动岛**：
  - **敲字出票态**：原生支持 `#` 标题、`**加粗**`、`*斜体*`、`~~删除线~~`、行内代码与 `- [ ] / - [x]` 复选框；每日零点单号自动归零从 **`NO.001`** 起算；顶栏提示词每隔 1s 立体翻牌，搭配 WebAudio 实时合成 4 套机械音效（老式打字机 / 钢琴音符 / 清脆水滴 / 温暖木琴）。
  - **岛内收件箱态**：无多余侧边抽屉，岛内 `待办 / 进行中 / 已完成 / 全部` 4 分段丝滑切换，支持原地勾选子任务、一键编辑回填、行内两步胶囊确认删除（删除后停留在列表页支持连续清理）。
  - **灵感闪念态**：同岛双类型，支持 `Shift + Tab` / `Alt + M` 或独立全局快捷键快速切换；自动提取中英文 `#标签`、支持自定义标签与置顶短名称、可与待办互转，且不计入待办红点与到期提醒。
  - **到期实时活动横条**：定时任务到期自动以水平发光胶囊顶置滑出，一键完成或稍后提醒。
- **每周循环提醒 + 单层紧凑暗夜日历**：
  - 全端零原生 OS 丑陋弹层，按 `Tab` 在待办正文下方展开单层 `#090c14` 黑曜石圆角日历（不顶走正在输入的正文）：顶栏右侧内置冰川青 `HH : MM` 时间胶囊（输满两位自动跳焦，支持上下键、冒号跳焦与滚轮微调），下方单行集成 **`每天` / `工作日` 与 `一~日` 7 枚圆形循环胶囊**，底栏实时预览循环摘要并保留快捷预设。
  - 循环待办带有 `🔁` 标识，点击「完成」时**原地自动滚期至下一次匹配周几**，自动重置状态、提醒标记及 Markdown 勾选框。
- **全端离线内嵌「霞鹜文楷」字体**：
  - 内置开源 **`LXGW WenKai Screen`**（正文）与 **`LXGW WenKai Mono`**（流水号、时间与代码），离线即享温润清晰的高级排版。
- **单页极简设置 + 原子持久化**：
  - 480px 单页流光设置中心，支持自定义本地存储目录、开机静默自启与数据原子落盘（`.tmp → fsync → rename`）。

---

## Obsidian 本地自动同步

在设置中心绑定任意 Obsidian Vault 目录后，小票创建、子任务勾选、编辑、滚期与删除都会实时同步为本地 Markdown：

- **按日汇总模式（`YYYY-MM-DD.md`）**：在 `## 🧾 双击待办` 下自动按 **`⏳ 进行中 → 📌 待办（⏰ 到期优先）→ ✅ 已完成`** 分区维护，灵感闪念写入 `💡 灵感闪念` 无复选框分区（转为待办后自动迁移），使用 `<!-- drt:start:ID -->...<!-- drt:end:ID -->` 精准锚点，绝不破坏原有日记内容。
- **独立卡片模式（`YYYY-MM-DD-NO.xxx.md`）**：每张小票生成带标准 YAML Frontmatter 的独立笔记，开箱兼容 Dataview。

---

## 下载与安装（v1.1.0 正式稳定版）

前往 **[Releases 页面](https://github.com/yuxiang1987/TwiceTodo/releases/tag/v1.1.0)** 下载 **Windows 10 / 11 (x64)** 稳定版安装包：

| 发布包 | 适用系统 | 说明 |
| :--- | :--- | :--- |
| **`TwiceTodo-v1.1.0-win-x64-Setup.exe`** | Windows 10 / 11 (64-bit) | 标准 NSIS 安装程序，支持自定义安装路径与开始菜单快捷方式，覆盖安装自动无损保留原有待办数据 |

> **提示**：独立开源项目暂未购买商业代码签名证书，Windows SmartScreen 首次运行如弹出提示，点击「更多信息 → 仍要运行」即可。

---

## 快捷键一览

| 快捷键 | 作用 | 可自定义 |
| :--- | :--- | :---: |
| **`双击 Alt`** | 全局唤出 / 隐藏灵动岛（任何窗口均可触发） | ✅ 设置中心自由录制 |
| **`Tab`** | 在正文下方打开 / 关闭暗夜日历与每周循环提醒 | — |
| **`Shift + Tab` / `Alt + M`** | 在待办与灵感闪念模式之间切换 | ✅ 设置中心可配独立热键 |
| **`Ctrl + Enter`** | 撕票投递或保存修改（缓慢收起并停留 5s 后缩球消失） | — |
| **`Esc`** | 收起小票纸条 / 隐藏灵动岛并无损保留草稿 | — |

---

## 本地开发与构建

环境要求：**Node.js 20+**、**npm 10+**（如需重新编译 Windows 原生热键钩子 `drt-hook.exe`，需 **.NET 8 SDK**）。

```bash
# 1. 安装依赖
npm install

# 2. 类型检查与全量单元测试（28 个测试文件 / 325 项用例）
npm run typecheck
npm test

# 3. 构建并在开发态运行
npm run build
npm start

# 4. 打包 Windows x64 安装包（输出至 release/）
npm run build && node scripts/verify-native-hook.mjs --platform=win32 && npx electron-builder --win nsis --x64
```

---

## 致谢

交互灵感来源于 [desk-typewriter](https://github.com/diego-fernandez-s/desk-typewriter)，字体采用开源项目 [霞鹜文楷 (LXGW WenKai)](https://github.com/lxgw/LxgwWenKai)，基于 Electron + TypeScript + WebAudio API 独立构建。
