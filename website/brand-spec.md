# TwiceTodo（双击待办）· 品牌资产与官网设计 Spec (`brand-spec.md`)

> 来源：项目唯一真源 [docs/BRAND_IDENTITY.md](../docs/BRAND_IDENTITY.md)、[src/renderer/common/tokens.css](../src/renderer/common/tokens.css)、[README.md](../README.md)。

## 1. 品牌与产品事实（已核验，严禁编造）

- **正式名称**：双击待办（中文）/ `TwiceTodo`（英文，固定拼写）；90s 彩蛋别名 `TODO.EXE`
- **主 Slogan**：不用打开软件，双击 Ctrl 即刻记待办。（EN: Skip opening the app. Double-tap Ctrl. Type. Done.）
- **短 Slogan**：双击即记，桌面零遮挡。
- **当前公开版本**：`v0.1.0-beta.1`（Windows 10/11 x64，提供标准安装版 `Setup.exe` 与免安装绿色便携版 `Portable.exe`；macOS 版本在后续计划中）
- **GitHub Releases**：`https://github.com/yuxiang1987/TwiceTodo/releases/tag/v0.1.0-beta.1`
- **技术栈**：Electron + TypeScript + WebAudio API，纯本地离线原子落盘（`.tmp → fsync → rename`）
- **禁用词**：不得使用「智能」「AI 助手」「效率大师」「收银/打单软件」；不编造用户评价、下载量数字或企业 logo 墙。

## 2. 真实品牌资产

| 资产 | 路径 | 用途 |
| :--- | :--- | :--- |
| 主图标（高分源图） | `build/icons/icon-512.png`（`icon-1024.png`） | 导航栏、首屏徽标、下载卡（单文件交付时 base64 内嵌） |
| 社交分享头图 | `build/icons/og-share.png` | Open Graph / 分享预览 |
| README 矢量图 | `assets/readme/hero.svg`、`assets/readme/workflow.svg` | 参考界面结构 |

## 3. 色彩真源（`tokens.css` 90s 复古 5 色板）

- 墨色描边与文字：`#1e1b3a`（`--retro-ink`）
- 复古紫：`#6352ab`（高光 `#7765c4` / 暗部 `#4d3e8f`）
- 奶油热敏纸：`#f6f0d6` / `#fffbe9`
- 90s 米灰机壳：`#e3dcc2`（高光 `#f1ebd4` / 暗部 `#c5bda0`）
- CRT 青绿（唯一状态色）：`#34b8a8`（高光 `#4fd1c1` / 暗部 `#239083`）
- 信号暖橘（唯一强调色）：`#f58434`（高光 `#ff9a52` / 暗部 `#d66a1e`）
- 印章红（仅限「已完成」印章与到期提醒）：`#d93b3b`

## 4. 官网核心内容 Spec（三方向共用同一套真实内容）

- **目标受众**：高频使用键盘的开发者、写作者、产品经理、知识工作者（尤其是 Obsidian 用户与讨厌桌面便签遮挡的重度电脑用户）。
- **输出格式与尺寸**：单文件响应式 HTML 官网初稿（验证视口 `1440×900` 桌面端与 `375×812` 移动端）。
- **必须涵盖的 6 块真实信息**：
  1. **首屏主张 + 下载入口**：主 Slogan + 副说明 + Windows v0.1.0-beta.1 下载 CTA + 真实产品界面/交互演练（不能只有纯文字）。
  2. **核心四步交互**：双击 Ctrl 瞬呼 → 敲击即吐 Markdown 热敏小票 → `Ctrl + Enter` 撕票入箱（3 秒悬停可撤回） → 点击像素电脑展开连续长卷并可勾选/盖红章。
  3. **平时 100% 隐身零遮挡**：像素级鼠标穿透看门狗，待机全隐藏，绝不拦一次点击。
  4. **中英文全联动 WebAudio 机械声学**：4 套实时合成键音（打字机 / 音乐盒 / 水滴 / 马林巴），拼音组字期间同步触发键帽与声音。
  5. **Obsidian 自动分区同步**：按日汇总（`YYYY-MM-DD.md` 锚点写入不破坏原日记）+ 独立卡片（YAML Frontmatter 兼容 Dataview），附真实 Markdown 预览。
  6. **快捷键一览 + 版本下载**：双击 Ctrl / Tab / Ctrl+Enter / Esc（支持在设置中心自定义呼出键）；安装版 & 便携版下载与 SmartScreen 诚实提示。
