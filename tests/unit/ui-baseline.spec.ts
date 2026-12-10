import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");

function readWorkspaceFile(relPath: string): string {
  return readFileSync(path.join(ROOT, relPath), "utf8");
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractCssRuleBlock(css: string, selectorRegex: RegExp): string {
  const clean = stripCssComments(css);
  const match = clean.match(selectorRegex);
  return match ? match[0] : "";
}

describe("P1-T01: mint 工业色板与三大核心部件拟物 DOM/CSS 基线契约", () => {
  const tokensCss = readWorkspaceFile("src/renderer/common/tokens.css");
  const islandCss = readWorkspaceFile("src/renderer/island/island.css");
  const islandHtml = readWorkspaceFile("src/renderer/island/index.html");
  const typewriterCss = readWorkspaceFile("src/renderer/typewriter/typewriter.css");
  const typewriterHtml = readWorkspaceFile("src/renderer/typewriter/index.html");
  const mailboxCss = readWorkspaceFile("src/renderer/mailbox/mailbox.css");
  const mailboxHtml = readWorkspaceFile("src/renderer/mailbox/index.html");

  describe("1. tokens.css 统一工业色板与默认 warm 暖黄热敏纸变量", () => {
    it("完整定义 :root / data-theme='mint' 全套工业设计变量", () => {
      expect(tokensCss).toMatch(/:root,\s*:root\[data-theme="mint"\]/);

      const requiredThemeVars = [
        "--shell-hi",
        "--shell-mid",
        "--shell-lo",
        "--shell-border",
        "--shell-inner",
        "--shell-inner-hi",
        "--plate-bg",
        "--plate-fg",
        "--plate-muted",
        "--brass-hi",
        "--brass-mid",
        "--brass-lo",
        "--brass-glow",
        "--accent-signal",
        "--accent-led",
        "--key-top",
        "--key-mid",
        "--key-lo",
        "--key-fg",
        "--key-rim",
        "--modal-bg",
        "--modal-card",
        "--modal-fg",
        "--modal-muted",
        "--modal-border",
      ];

      for (const token of requiredThemeVars) {
        expect(tokensCss, `missing theme token ${token}`).toMatch(
          new RegExp(`${token}\\s*:`)
        );
      }
    });

    it("完整定义 :root / data-paper='warm' 暖黄热敏纸变量与共享热敏纸类", () => {
      expect(tokensCss).toMatch(/:root,\s*:root\[data-paper="warm"\]/);

      const requiredPaperVars = [
        "--paper-bg",
        "--paper-ink",
        "--paper-muted",
        "--paper-rule",
        "--paper-shadow",
        "--paper-stamp",
        "--paper-code-bg",
      ];

      for (const token of requiredPaperVars) {
        expect(tokensCss, `missing paper token ${token}`).toMatch(
          new RegExp(`${token}\\s*:`)
        );
      }

      expect(tokensCss).toMatch(/\.rcp-paper,\s*\.receipt\s*\{[\s\S]*width:\s*264px;/);
      expect(tokensCss).toMatch(/\.rcp-paper::before,\s*\.receipt::before/);
    });
  });

  describe("2. 统一色板红线：三大窗口外链 tokens.css 且无孤立硬编码主题色", () => {
    it("三大窗口 HTML 外链 ../common/tokens.css 与局部 CSS，且无内联 <style>", () => {
      const pairs: Array<[string, string, string]> = [
        ["island", islandHtml, "./island.css"],
        ["typewriter", typewriterHtml, "./typewriter.css"],
        ["mailbox", mailboxHtml, "./mailbox.css"],
      ];

      for (const [name, html, localCss] of pairs) {
        expect(html, `${name} missing tokens.css link`).toContain(
          'href="../common/tokens.css"'
        );
        expect(html, `${name} missing local css link`).toContain(
          `href="${localCss}"`
        );
        expect(html, `${name} should not contain inline <style>`).not.toMatch(
          /<style[\s>]/i
        );
      }
    });

    it("三大 CSS 文件严禁孤立硬编码主题色 hex，所有主题与纸张色均引用 var(--*)", () => {
      const allowedPhysicalBlackHex = new Set(["#0a0c0e", "#000", "#000000"]);
      const files: Array<[string, string]> = [
        ["island.css", islandCss],
        ["typewriter.css", typewriterCss],
        ["mailbox.css", mailboxCss],
      ];

      for (const [filename, content] of files) {
        const clean = stripCssComments(content);
        expect(clean, `${filename} must reference var(--*)`).toContain("var(--");

        // 仅在属性值位置检查 hex 颜色（排除 #islandRoot 等 ID 选择器）
        const propHexMatches = [...clean.matchAll(/:\s*[^;{}]*?(#[0-9a-fA-F]{3,8})\b/g)];
        const forbidden = propHexMatches
          .map((m) => (m[1] ?? "").toLowerCase())
          .filter((hex) => hex.length > 0 && !allowedPhysicalBlackHex.has(hex));

        expect(
          forbidden,
          `${filename} contains hardcoded theme hex color(s): ${forbidden.join(", ")}`
        ).toEqual([]);
      }
    });
  });

  describe("3. 部件一：灵动岛几何不变量、三归零红线与 P0 锚点兼容", () => {
    it("满足 328×48px 激活态、302px 锯齿槽 > 264px 单票宽", () => {
      expect(islandCss).toMatch(/\.dynamic-island\s*\{[\s\S]*?width:\s*236px;[\s\S]*?height:\s*44px;/);
      expect(islandCss).toMatch(
        /\.dynamic-island\.active[\s\S]*?width:\s*328px;[\s\S]*?height:\s*48px;/
      );
      expect(islandCss).toMatch(/#islandSlot,\s*\.island-slot-bar\s*\{[\s\S]*?width:\s*210px;[\s\S]*?height:\s*5px;/);
      expect(islandCss).toMatch(/\.dynamic-island\.active\s+\.island-slot-bar[\s\S]*?width:\s*302px;/);

      const activeSlotWidth = 302;
      const singleReceiptWidth = 264;
      expect(activeSlotWidth).toBeGreaterThan(singleReceiptWidth);
    });

    it("吐纸视口关闭态严格三归零（零 22px 残纸边），基于 max-height 200ms 弹性过渡且仅 .open 赋予 padding-bottom: 22px", () => {
      const closedBlock = extractCssRuleBlock(
        islandCss,
        /#feederViewport,\s*\.ticket-feeder-viewport\s*\{[^}]*\}/
      );
      expect(closedBlock).toContain("width: 304px;");
      expect(closedBlock).toContain("margin-top: -5px;");
      expect(closedBlock).toContain("max-height: 0;");
      expect(closedBlock).not.toMatch(/(?:^|[;\s])height\s*:/);
      expect(closedBlock).toContain("padding: 0 20px 0;");
      expect(closedBlock).toContain("opacity: 0;");
      expect(closedBlock).toContain("overflow: hidden;");
      expect(closedBlock).toContain("pointer-events: none;");
      expect(closedBlock).toContain("max-height 200ms cubic-bezier(0.2, 0.9, 0.3, 1.04)");

      const openBlock = extractCssRuleBlock(
        islandCss,
        /#feederViewport\.open,\s*\.ticket-feeder-viewport\.open\s*\{[^}]*\}/
      );
      expect(openBlock).not.toContain("height: auto;");
      expect(openBlock).toContain("max-height: 65vh;");
      expect(openBlock).toContain("padding: 0 20px 22px;");
      expect(openBlock).toContain("opacity: 1;");
      expect(openBlock).toContain("pointer-events: auto;");
      expect(openBlock).not.toMatch(/flex\s*:\s*1\b/);
    });

    it("#imeInput 直挂 body 且完整保留 P0 DOM IDs 与拟物屏元素", () => {
      const bodyStart = islandHtml.indexOf("<body");
      const imePos = islandHtml.indexOf('id="imeInput"');
      const rootPos = islandHtml.indexOf('id="islandRoot"');
      expect(bodyStart).toBeGreaterThan(-1);
      expect(imePos).toBeGreaterThan(bodyStart);
      expect(imePos).toBeLessThan(rootPos);

      for (const hook of [
        'id="imeInput"',
        'id="islandRoot"',
        'id="islandCapsule"',
        "data-hit-solid",
        'id="islandStatus"',
        'id="islandClock"',
        'id="islandSlot"',
        'id="feederViewport"',
        'class="turing-wing left"',
        'class="turing-wing right"',
        'class="turing-corner tl"',
        'class="turing-corner tr"',
        'class="turing-corner bl"',
        'class="turing-corner br"',
        'class="turing-pointer"',
        'class="island-screen"',
        'class="island-led-ring"',
        'id="islandFace"',
        'class="island-face-svg"',
        'class="island-eq"',
      ]) {
        expect(islandHtml, `island HTML missing ${hook}`).toContain(hook);
      }
    });
  });

  describe("4. 部件二：无纸机械打字机 584px 外壳与 5 行圆键帽契约", () => {
    it("满足 584px 机身、38×35px 圆键、72px 宽键、206px 空格与 translateY(3.5px)", () => {
      expect(typewriterCss).toMatch(/translate\(-50%,\s*112%\)/);
      expect(typewriterCss).toMatch(/translate\(-50%,\s*0%\)/);
      expect(typewriterCss).toMatch(/#typewriterBody,\s*\.tw-chassis\s*\{[\s\S]*?width:\s*584px;/);
      expect(typewriterCss).toMatch(/\.tw-key\s*\{[\s\S]*?width:\s*38px;[\s\S]*?height:\s*35px;[\s\S]*?border-radius:\s*50%;/);
      expect(typewriterCss).toMatch(/\.tw-key\.wide\s*\{[\s\S]*?min-width:\s*72px;/);
      expect(typewriterCss).toMatch(/\.tw-key\.space\s*\{[\s\S]*?width:\s*206px;/);
      expect(typewriterCss).toMatch(/\.tw-key\.pressed,\s*\.tw-key\.is-pressed\s*\{[\s\S]*?transform:\s*translateY\(3\.5px\);/);
    });

    it("包含完整 5 行圆键帽与全部 data-code / data-action / data-value 钩子", () => {
      for (const hook of [
        'id="typewriterRoot"',
        'id="typewriterBody"',
        "data-hit-solid",
        'id="twLastCode"',
        "HERMES DESK · CN/EN TYPEWRITER",
      ]) {
        expect(typewriterHtml, `typewriter HTML missing ${hook}`).toContain(hook);
      }

      const rowMatches = typewriterHtml.match(/class="tw-row"/g) ?? [];
      expect(rowMatches.length).toBe(5);

      const requiredCodes = [
        "Digit1", "Digit2", "Digit3", "Digit4", "Digit5",
        "Digit6", "Digit7", "Digit8", "Digit9", "Digit0", "Backspace",
        "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP",
        "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL", "Tab",
        "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM", "Enter", "Submit",
        "Space",
      ];

      for (const code of requiredCodes) {
        expect(typewriterHtml, `typewriter HTML missing key ${code}`).toContain(
          `data-code="${code}"`
        );
      }
    });
  });

  describe("5. 部件三：96×88px 三段式复古 CRT 电脑邮箱、248/238/232 几何闭环与零抽屉红线", () => {
    it("满足 96×88px 透明无框阶梯剪影、72×54px 显示器 / 44×5px 颈部 / 96×24px 主机箱、22px 齿轮钮与 0px 轴纸对齐", () => {
      expect(mailboxCss).toMatch(/\.mailbox-orb\s*\{[\s\S]*?width:\s*96px;[\s\S]*?height:\s*88px;[\s\S]*?background:\s*transparent;/);
      expect(mailboxCss).toMatch(/\.crt-monitor\s*\{[\s\S]*?width:\s*72px;[\s\S]*?height:\s*54px;/);
      expect(mailboxCss).toMatch(/\.crt-neck\s*\{[\s\S]*?width:\s*44px;[\s\S]*?height:\s*5px;/);
      expect(mailboxCss).toMatch(/\.crt-base\s*\{[\s\S]*?width:\s*96px;[\s\S]*?height:\s*24px;/);
      expect(mailboxCss).toMatch(/\.mb-gear-btn\s*\{[\s\S]*?width:\s*22px;[\s\S]*?height:\s*22px;/);

      const basketClosed = extractCssRuleBlock(
        mailboxCss,
        /\.mb-history-basket\s*\{[^}]*\}/
      );
      expect(basketClosed).toContain("width: 248px;");
      expect(basketClosed).toContain("height: 0;");
      expect(basketClosed).toContain("opacity: 0;");
      expect(basketClosed).toContain("transform: scaleX(0.22);");
      expect(basketClosed).toContain("overflow: hidden;");
      expect(basketClosed).toContain("pointer-events: none;");

      const basketActive = extractCssRuleBlock(
        mailboxCss,
        /\.mb-history-basket\.active\s*\{[^}]*\}/
      );
      expect(basketActive).toContain("width: 248px;");
      expect(basketActive).toContain("height: 14px;");
      expect(basketActive).toContain("box-sizing: border-box;");
      expect(basketActive).toContain("border: 1.5px solid var(--shell-border);");
      expect(basketActive).toContain("padding: 0 3.5px;");

      expect(mailboxCss).toMatch(/\.mb-exit-slot\s*\{[\s\S]*?width:\s*238px;[\s\S]*?height:\s*4px;/);
      expect(mailboxCss).toMatch(/\.mb-roll-stage\s*\{[\s\S]*?width:\s*298px;/);
      expect(mailboxCss).toMatch(/\.paper-left-tabs\s*\{[\s\S]*?width:\s*48px;/);
      expect(mailboxCss).toMatch(/\.continuous-paper\s*\{[\s\S]*?width:\s*232px;/);

      // 横向像素级闭合与 0px 中心线对齐算式校验
      const basketOuter = 248;
      const basketBorder = 1.5;
      const basketPadding = 3.5;
      const basketInner = basketOuter - 2 * basketBorder - 2 * basketPadding;
      const exitSlotWidth = 238;
      const paperWidth = 232;
      const stageWidth = 298;
      const rightPad = 8;
      const leftPad = 12;
      const tabWidth = 48;
      const tabOverlap = -2;

      expect(basketInner).toBe(exitSlotWidth);
      expect(exitSlotWidth).toBeGreaterThan(paperWidth);
      expect(leftPad + tabWidth + tabOverlap + paperWidth + rightPad).toBe(stageWidth);

      const slotCenterFromAnchor = basketBorder + basketPadding + exitSlotWidth / 2;
      const paperCenterFromAnchor = rightPad + paperWidth / 2;
      expect(slotCenterFromAnchor).toBe(124);
      expect(paperCenterFromAnchor).toBe(124);
      expect(slotCenterFromAnchor - paperCenterFromAnchor).toBe(0);
    });

    it("支持 .align-left 镜像与 .spit-up 向上吐纸，禁用 flex: 1 与侧边栏抽屉", () => {
      expect(mailboxCss).toContain(".mailbox-anchor.align-left");
      expect(mailboxCss).toContain(".mailbox-anchor.spit-up");

      const rollScrollBlock = extractCssRuleBlock(
        mailboxCss,
        /\.mb-roll-scroll\s*\{[^}]*\}/
      );
      expect(rollScrollBlock).not.toMatch(/flex\s*:\s*1\b/);
      expect(rollScrollBlock).toContain("flex: 0 0 auto;");
      expect(rollScrollBlock).toContain("scrollbar-width: none;");

      // 严禁任何侧边栏抽屉
      expect(mailboxCss.toLowerCase()).not.toContain("drawer");
      expect(mailboxHtml.toLowerCase()).not.toContain("drawer");

      // 平时零遮挡穿透红线：298px 根容器在可见态保持 pointer-events: none，隐藏态禁用 .mailbox-orb 命中
      const mailboxVisibleBlock = extractCssRuleBlock(
        mailboxCss,
        /#mailboxRoot\.is-open,\s*\.mailbox-anchor\.visible\s*\{[^}]*\}/
      );
      expect(mailboxVisibleBlock).not.toContain("pointer-events: auto");

      const hiddenOrbBlock = extractCssRuleBlock(
        mailboxCss,
        /#mailboxRoot:not\(\.is-open\):not\(\.visible\)\s+\.mailbox-orb\s*\{[^}]*\}/
      );
      expect(hiddenOrbBlock).toContain("pointer-events: none;");

      // 统一色板：.mailbox-orb.active 使用 --brass-glow 变量而非硬编码黄铜 rgba
      const activeOrbBlock = extractCssRuleBlock(
        mailboxCss,
        /\.mailbox-orb\.active\s*\{[^}]*\}/
      );
      expect(activeOrbBlock).toContain("var(--brass-glow)");
      expect(activeOrbBlock).not.toMatch(/rgba\(\s*235\s*,\s*208\s*,\s*151/);

      for (const hook of [
        'id="mailboxRoot"',
        'id="mailboxUnit"',
        "data-hit-solid",
        'class="crt-back"',
        'class="crt-monitor"',
        'class="crt-neck"',
        'class="crt-base"',
        'class="crt-vents"',
        'class="crt-leds"',
        'class="crt-floppy"',
        'class="orb-hood"',
        'class="orb-slot"',
        'class="robot-screen"',
        'class="robot-face-svg"',
        'class="robot-marquee"',
        'id="robotMarqueeA"',
        'id="robotMarqueeB"',
        'id="orbBadge"',
        'id="mbGearBtn"',
        'id="mbHistoryBasket"',
        'class="mb-exit-slot"',
        'id="mbRollStage"',
        'id="mbRollScroll"',
        'id="paperLeftTabs"',
        'id="continuousPaper"',
      ]) {
        expect(mailboxHtml, `mailbox HTML missing ${hook}`).toContain(hook);
      }
      expect(mailboxHtml).not.toContain("robot-ear");
      expect(mailboxCss).not.toContain(".robot-ear");
    });
  });
});

describe("P2-T05: 4 套全系统统一工业设计色板与材质差异化契约", () => {
  const tokensCss = readWorkspaceFile("src/renderer/common/tokens.css");
  const islandCss = readWorkspaceFile("src/renderer/island/island.css");
  const typewriterCss = readWorkspaceFile("src/renderer/typewriter/typewriter.css");
  const mailboxCss = readWorkspaceFile("src/renderer/mailbox/mailbox.css");

  function extractThemeBlock(theme: "mint" | "braun" | "obsidian" | "chomp"): string {
    const pattern =
      theme === "mint"
        ? /:root,\s*:root\[data-theme="mint"\]\s*\{[^}]*\}/
        : new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{[^}]*\\}`);
    return extractCssRuleBlock(tokensCss, pattern);
  }

  it("1. mint 默认主题包含完整色板与默认材质语义变量", () => {
    const mintBlock = extractThemeBlock("mint");
    expect(mintBlock).toBeTruthy();

    const expectedMintTokens: Record<string, string> = {
      "--shell-hi": "#93b8a1",
      "--shell-mid": "#759b84",
      "--shell-lo": "#587a65",
      "--shell-border": "#adcbb8",
      "--shell-inner": "#1d221f",
      "--plate-bg": "#efe6d2",
      "--plate-fg": "#23201c",
      "--brass-hi": "#ebd097",
      "--brass-mid": "#c59b52",
      "--brass-lo": "#8f6b2d",
      "--accent-signal": "#cf5132",
      "--accent-led": "#7bf0b2",
      "--key-top": "#fbf7ec",
      "--key-mid": "#e0d4bc",
      "--key-lo": "#bfb196",
      "--key-fg": "#231f1c",
      "--key-rim": "#d8d6cf",
      "--modal-bg": "#f4efe4",
      "--modal-card": "#ebe3d3",
      "--modal-muted": "#615a4f",
      "--modal-accent-fg": "#b53d20",
      "--shell-border-width": "1.5px",
      "--orb-border-width": "2px",
      "--key-rim-width": "1.8px",
      "--shell-hint-fg": "#18241d",
      "--shell-hint-shadow": "none",
      "--mailbox-icon-fg": "#18241d",
      "--status-done-fg": "#156139",
      "--status-due-fg": "#a4260b",
    };

    for (const [token, val] of Object.entries(expectedMintTokens)) {
      expect(mintBlock, `mint missing ${token}: ${val}`).toContain(`${token}: ${val};`);
    }

    for (const shadowVar of [
      "--shell-shadow",
      "--island-shadow",
      "--island-active-shadow",
      "--typewriter-shadow",
      "--orb-shadow",
      "--orb-active-shadow",
      "--modal-shadow",
      "--shell-hint-shadow",
    ]) {
      expect(mintBlock, `mint missing ${shadowVar}`).toMatch(new RegExp(`${shadowVar}\\s*:`));
    }
  });

  it("2. braun（博朗暖灰）完整色值与浅壳深字/深图标反转规则 (#1d1e20)", () => {
    const braunBlock = extractThemeBlock("braun");
    expect(braunBlock).toBeTruthy();

    const expectedBraunTokens: Record<string, string> = {
      "--shell-hi": "#efece6",
      "--shell-mid": "#dcd7ce",
      "--shell-lo": "#bfb9ae",
      "--shell-border": "#8f897e",
      "--shell-inner": "#1d1e20",
      "--shell-inner-hi": "#2b2d30",
      "--shell-well-lo": "#111214",
      "--plate-bg": "#232427",
      "--plate-fg": "#f3f1ec",
      "--plate-muted": "#9a968e",
      "--brass-hi": "#ff7b47",
      "--brass-mid": "#ea5822",
      "--brass-lo": "#b83d10",
      "--brass-glow": "rgba(234, 88, 34, 0.36)",
      "--accent-signal": "#c43d10",
      "--accent-signal-hi": "#ff7b47",
      "--accent-led": "#ff8533",
      "--key-top": "#f7f5f0",
      "--key-mid": "#e3dfd7",
      "--key-lo": "#c7c2b8",
      "--key-fg": "#1d1e20",
      "--key-rim": "#b7b2a8",
      "--modal-bg": "#ece9e2",
      "--modal-card": "#e0dcd3",
      "--modal-fg": "#1d1e20",
      "--modal-muted": "#5c5952",
      "--modal-border": "rgba(29, 30, 32, 0.16)",
      "--modal-accent-fg": "#ad340b",
      "--shell-hint-fg": "#1d1e20",
      "--shell-hint-shadow": "none",
      "--mailbox-icon-fg": "#1d1e20",
    };

    for (const [token, val] of Object.entries(expectedBraunTokens)) {
      expect(braunBlock, `braun missing ${token}: ${val}`).toContain(`${token}: ${val};`);
    }
  });

  it("3. obsidian（暗曜黑金）完整色值、金圈 (#c9a25d) 与暖金灯 (#f5b95f)", () => {
    const obsidianBlock = extractThemeBlock("obsidian");
    expect(obsidianBlock).toBeTruthy();

    const expectedObsidianTokens: Record<string, string> = {
      "--shell-hi": "#32363f",
      "--shell-mid": "#22252c",
      "--shell-lo": "#15171c",
      "--shell-border": "#c9a25d",
      "--shell-inner": "#0d0e12",
      "--shell-inner-hi": "#181a21",
      "--shell-well-lo": "#08090c",
      "--plate-bg": "#16181e",
      "--plate-fg": "#ebd7b2",
      "--plate-muted": "#9a8b70",
      "--brass-hi": "#ebd097",
      "--brass-mid": "#c9a25d",
      "--brass-lo": "#8c6c34",
      "--brass-glow": "rgba(201, 162, 93, 0.42)",
      "--accent-signal": "#d94832",
      "--accent-signal-hi": "#ef634d",
      "--accent-led": "#f5b95f",
      "--key-top": "#2e323b",
      "--key-mid": "#22252c",
      "--key-lo": "#17191e",
      "--key-fg": "#efe2c8",
      "--key-rim": "#c9a25d",
      "--key-stem": "#0d0e12",
      "--key-stem-pressed": "#07080a",
      "--modal-bg": "#1e2128",
      "--modal-card": "#272b34",
      "--modal-fg": "#efe8da",
      "--modal-muted": "#9aa0ad",
      "--modal-border": "rgba(201, 162, 93, 0.24)",
      "--modal-accent-fg": "#f26b55",
      "--shell-hint-fg": "#ebd7b2",
      "--shell-hint-shadow": "0 1px 2px rgba(0, 0, 0, 0.45)",
      "--mailbox-icon-fg": "#ebd7b2",
    };

    for (const [token, val] of Object.entries(expectedObsidianTokens)) {
      expect(obsidianBlock, `obsidian missing ${token}: ${val}`).toContain(`${token}: ${val};`);
    }
  });

  it("4. chomp（潮玩搪胶）完整色值、2.5px 粗黑描边 (#111315)、2px 黑键圈 (#141517) 与 5px 6px 0 #0b0c0e 硬边投影", () => {
    const chompBlock = extractThemeBlock("chomp");
    expect(chompBlock).toBeTruthy();

    const expectedChompTokens: Record<string, string> = {
      "--shell-hi": "#96dc2e",
      "--shell-mid": "#78b81e",
      "--shell-lo": "#558711",
      "--shell-border": "#111315",
      "--shell-inner": "#16181c",
      "--shell-inner-hi": "#23262c",
      "--shell-well-lo": "#0c0d10",
      "--plate-bg": "#f3e7cf",
      "--plate-fg": "#141517",
      "--plate-muted": "#666055",
      "--brass-hi": "#ff8a42",
      "--brass-mid": "#f26722",
      "--brass-lo": "#bd4309",
      "--brass-glow": "rgba(242, 103, 34, 0.42)",
      "--accent-signal": "#f26722",
      "--accent-signal-hi": "#ff8a42",
      "--accent-led": "#a9f52c",
      "--key-top": "#f6ecd7",
      "--key-mid": "#e6d7b8",
      "--key-lo": "#c9b793",
      "--key-fg": "#151618",
      "--key-rim": "#141517",
      "--key-stem": "#141517",
      "--key-stem-pressed": "#0b0c0e",
      "--modal-bg": "#f2e7d1",
      "--modal-card": "#e7d9be",
      "--modal-fg": "#141517",
      "--modal-muted": "#5d574c",
      "--modal-border": "#111315",
      "--modal-accent-fg": "#a83505",
      "--accent-key-fg": "#141517",
      "--badge-fg": "#141517",
      "--shell-border-width": "2.5px",
      "--orb-border-width": "2.5px",
      "--key-rim-width": "2px",
      "--shell-shadow": "5px 6px 0 #0b0c0e",
      "--island-shadow": "5px 6px 0 #0b0c0e",
      "--island-active-shadow": "5px 6px 0 #0b0c0e",
      "--typewriter-shadow": "5px 6px 0 #0b0c0e",
      "--orb-shadow": "5px 6px 0 #0b0c0e",
      "--orb-active-shadow": "5px 6px 0 #0b0c0e",
      "--modal-shadow": "5px 6px 0 #0b0c0e",
      "--shell-hint-fg": "#141517",
      "--shell-hint-shadow": "none",
      "--mailbox-icon-fg": "#141517",
    };

    for (const [token, val] of Object.entries(expectedChompTokens)) {
      expect(chompBlock, `chomp missing ${token}: ${val}`).toContain(`${token}: ${val};`);
    }
  });

  it("5. 三大组件 CSS 正确绑定差异化材质变量，且 .mb-history-basket.active 保持 238px 内净宽不塌陷", () => {
    const islandShell = extractCssRuleBlock(islandCss, /\.dynamic-island\s*\{[^}]*\}/);
    expect(islandShell).toContain("border: 2px solid var(--turing-corner);");
    expect(islandShell).toContain("box-shadow: var(--island-shadow);");

    const islandActive = extractCssRuleBlock(
      islandCss,
      /\.dynamic-island\.active,\s*#islandRoot\.is-open\s+\.dynamic-island\s*\{[^}]*\}/
    );
    expect(islandActive).toContain("box-shadow: var(--island-active-shadow);");

    const twChassis = extractCssRuleBlock(typewriterCss, /#typewriterBody,\s*\.tw-chassis\s*\{[^}]*\}/);
    expect(twChassis).toContain("border: var(--shell-border-width, 1.5px) solid var(--shell-border);");
    expect(twChassis).toContain("box-shadow: var(--typewriter-shadow);");

    const twHints = extractCssRuleBlock(typewriterCss, /\.tw-hints\s*\{[^}]*\}/);
    expect(twHints).toContain("color: var(--shell-hint-fg);");
    expect(twHints).toContain("text-shadow: var(--shell-hint-shadow);");

    const twKey = extractCssRuleBlock(typewriterCss, /\.tw-key\s*\{[^}]*\}/);
    expect(twKey).toContain("border: var(--key-rim-width, 1.8px) solid var(--key-rim);");

    const crtMonitor = extractCssRuleBlock(mailboxCss, /^\.crt-monitor\s*\{[^}]*\}/m);
    expect(crtMonitor).toContain("border: var(--orb-border-width, 2px) solid var(--shell-border);");

    const crtBase = extractCssRuleBlock(mailboxCss, /^\.crt-base\s*\{[^}]*\}/m);
    expect(crtBase).toContain("border: var(--orb-border-width, 2px) solid var(--shell-border);");

    const mailboxOrbActive = extractCssRuleBlock(mailboxCss, /\.mailbox-orb\.active\s*\{[^}]*\}/);
    expect(mailboxOrbActive).toContain("var(--brass-glow)");

    const robotScreen = extractCssRuleBlock(mailboxCss, /\.robot-screen\s*\{[^}]*\}/);
    expect(robotScreen).toContain("background: var(--robot-screen-bg);");
    expect(robotScreen).toContain("border: 1.5px solid var(--robot-screen-border);");

    // 4 套主题均完整定义方案 B 复古 CRT 与图灵机语义 Token
    const requiredRobotTokens = [
      "--robot-screen-bg",
      "--robot-screen-border",
      "--robot-eye-happy",
      "--robot-eye-angry",
      "--robot-eye-sad",
      "--robot-eye-joy",
      "--robot-blush",
      "--robot-marquee-fg",
      "--robot-ear-inner",
      "--crt-scanline",
      "--turing-corner",
    ];
    for (const theme of ["mint", "braun", "obsidian", "chomp"] as const) {
      const block = extractThemeBlock(theme);
      for (const token of requiredRobotTokens) {
        expect(block, `${theme} missing ${token}`).toMatch(new RegExp(`${token}\\s*:`));
      }
    }

    // 关键几何防坑：出纸轴展开态必须固定 1.5px border + 3.5px padding 以保障 238px 内净宽
    const basketActive = extractCssRuleBlock(mailboxCss, /\.mb-history-basket\.active\s*\{[^}]*\}/);
    expect(basketActive).toContain("border: 1.5px solid var(--shell-border);");
    expect(basketActive).toContain("padding: 0 3.5px;");
  });
});

describe("P4-T04: 视觉 Token WCAG 2.1 对比度校准与动效曲线冻结契约 (MF-04~09, PL-03/05~09)", () => {
  const tokensCss = readWorkspaceFile("src/renderer/common/tokens.css");
  const settingsCss = readWorkspaceFile("src/renderer/settings/settings.css");
  const islandCss = readWorkspaceFile("src/renderer/island/island.css");
  const typewriterCss = readWorkspaceFile("src/renderer/typewriter/typewriter.css");
  const mailboxCss = readWorkspaceFile("src/renderer/mailbox/mailbox.css");

  function parseHexRgb(hex: string): [number, number, number] {
    const clean = hex.trim().replace(/^#/, "");
    const full =
      clean.length === 3
        ? clean
            .split("")
            .map((ch) => ch + ch)
            .join("")
        : clean;
    const n = Number.parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function relativeLuminance(rgb: [number, number, number]): number {
    const toLinear = (c: number) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const [r, g, b] = rgb.map(toLinear) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(fgHex: string, bgHex: string): number {
    const l1 = relativeLuminance(parseHexRgb(fgHex));
    const l2 = relativeLuminance(parseHexRgb(bgHex));
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function compositeRgbaOverHex(
    rgba: [number, number, number, number],
    bgHex: string
  ): [number, number, number] {
    const [br, bg, bb] = parseHexRgb(bgHex);
    const [fr, fg, fb, a] = rgba;
    return [
      Math.round(fr * a + br * (1 - a)),
      Math.round(fg * a + bg * (1 - a)),
      Math.round(fb * a + bb * (1 - a)),
    ];
  }

  function contrastRatioOverRgb(fgHex: string, bgRgb: [number, number, number]): number {
    const l1 = relativeLuminance(parseHexRgb(fgHex));
    const l2 = relativeLuminance(bgRgb);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function extractTokenValue(block: string, tokenName: string): string {
    const m = block.match(new RegExp(`${tokenName}\\s*:\\s*([^;]+);`));
    return m?.[1]?.trim() ?? "";
  }

  function extractThemeBlock(theme: "mint" | "braun" | "obsidian" | "chomp"): string {
    const pattern =
      theme === "mint"
        ? /:root,\s*:root\[data-theme="mint"\]\s*\{[^}]*\}/
        : new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{[^}]*\\}`);
    return extractCssRuleBlock(tokensCss, pattern);
  }

  it("MF-04: #feederViewport 采用 max-height 200ms 弹性过渡，关闭态零残纸边且无 height: auto / flex: 1", () => {
    const closed = extractCssRuleBlock(
      islandCss,
      /#feederViewport,\s*\.ticket-feeder-viewport\s*\{[^}]*\}/
    );
    const open = extractCssRuleBlock(
      islandCss,
      /#feederViewport\.open,\s*\.ticket-feeder-viewport\.open\s*\{[^}]*\}/
    );

    expect(closed).toContain("max-height: 0;");
    expect(closed).toContain("padding: 0 20px 0;");
    expect(closed).toContain("overflow: hidden;");
    expect(closed).toContain("opacity: 0;");
    expect(closed).toContain("pointer-events: none;");
    expect(closed).toContain("max-height 200ms cubic-bezier(0.2, 0.9, 0.3, 1.04)");
    expect(closed).toContain("opacity 140ms ease");
    expect(closed).toContain("padding-bottom 140ms ease");
    expect(closed).not.toMatch(/(?:^|[;\s])height\s*:/);

    expect(open).toContain("max-height: 65vh;");
    expect(open).toContain("padding: 0 20px 22px;");
    expect(open).toContain("overflow-y: auto;");
    expect(open).toContain("overflow-x: hidden;");
    expect(open).toContain("scrollbar-width: none;");
    expect(open).not.toContain("height: auto;");
    expect(open).not.toMatch(/flex\s*:\s*1\b/);
  });

  it("PL-03 & PL-05: 出纸轴收紧至 140ms；灵动岛与打字机进场 360ms / 退场 240ms 分离", () => {
    const basket = extractCssRuleBlock(mailboxCss, /\.mb-history-basket\s*\{[^}]*\}/);
    expect(basket).toContain("opacity 120ms ease");
    expect(basket).toContain("transform 140ms cubic-bezier(0.22, 1.2, 0.36, 1)");
    expect(basket).toContain("height 140ms ease");

    const islandExit = extractCssRuleBlock(islandCss, /#islandRoot,\s*\.island-wrap\s*\{[^}]*\}/);
    const islandEnter = extractCssRuleBlock(
      islandCss,
      /#islandRoot\.is-open,\s*\.island-wrap\.visible\s*\{[^}]*\}/
    );
    expect(islandExit).toContain("transform 240ms cubic-bezier(0.4, 0, 0.6, 1)");
    expect(islandExit).toContain("opacity 200ms ease");
    expect(islandEnter).toContain("transform 360ms cubic-bezier(0.22, 1, 0.36, 1)");
    expect(islandEnter).toContain("opacity 240ms ease");

    const twExit = extractCssRuleBlock(
      typewriterCss,
      /#typewriterRoot,\s*\.typewriter-dock\s*\{[^}]*\}/
    );
    const twEnter = extractCssRuleBlock(
      typewriterCss,
      /#typewriterRoot\.is-open,\s*\.typewriter-dock\.open\s*\{[^}]*\}/
    );
    expect(twExit).toContain("transform 240ms cubic-bezier(0.4, 0, 0.6, 1)");
    expect(twExit).toContain("opacity 200ms ease");
    expect(twEnter).toContain("transform 360ms cubic-bezier(0.22, 1, 0.36, 1)");
    expect(twEnter).toContain("opacity 240ms ease");
  });

  it("MF-05 & MF-06: braun 描边 #8f897e 与主强调色 #c43d10 达 WCAG 2.1 基准", () => {
    const braun = extractThemeBlock("braun");
    const border = extractTokenValue(braun, "--shell-border");
    const accent = extractTokenValue(braun, "--accent-signal");

    expect(border).toBe("#8f897e");
    expect(accent).toBe("#c43d10");

    // 非文本描边对浅色桌面 (#ffffff) >= 3.0:1
    expect(contrastRatio(border, "#ffffff")).toBeGreaterThanOrEqual(3.0);
    // 强调色对角标白字 (#ffffff) 与强调键帽字 (#fff9f4) 均 >= 4.5:1 AA
    expect(contrastRatio("#ffffff", accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#fff9f4", accent)).toBeGreaterThanOrEqual(4.5);
  });

  it("MF-07 & PL-09: chomp 黑字覆写、4 套主题 --modal-accent-fg 全员 AA 及 settings.css 零硬编码", () => {
    const mint = extractThemeBlock("mint");
    const braun = extractThemeBlock("braun");
    const obsidian = extractThemeBlock("obsidian");
    const chomp = extractThemeBlock("chomp");

    // chomp 显式黑字覆写 + KP-07 粗黑描边硬阴影保留
    expect(extractTokenValue(chomp, "--accent-key-fg")).toBe("#141517");
    expect(extractTokenValue(chomp, "--badge-fg")).toBe("#141517");
    expect(extractTokenValue(chomp, "--shell-border")).toBe("#111315");
    expect(extractTokenValue(chomp, "--shell-border-width")).toBe("2.5px");
    expect(extractTokenValue(chomp, "--shell-shadow")).toBe("5px 6px 0 #0b0c0e");
    expect(extractTokenValue(chomp, "--shell-mid")).toBe("#78b81e");
    expect(contrastRatio("#141517", extractTokenValue(chomp, "--accent-signal"))).toBeGreaterThanOrEqual(4.5);

    // 4 套主题 --modal-accent-fg 在各自的 --modal-bg 与 --modal-card 上 100% >= 4.5:1 AA
    const resolvedThemeAccents: Array<{
      name: string;
      accentFg: string;
      modalBg: string;
      modalCard: string;
    }> = [
      {
        name: "mint",
        accentFg: extractTokenValue(mint, "--modal-accent-fg"),
        modalBg: extractTokenValue(mint, "--modal-bg"),
        modalCard: extractTokenValue(mint, "--modal-card"),
      },
      {
        name: "braun",
        accentFg: extractTokenValue(braun, "--modal-accent-fg"),
        modalBg: extractTokenValue(braun, "--modal-bg"),
        modalCard: extractTokenValue(braun, "--modal-card"),
      },
      {
        name: "obsidian",
        accentFg: extractTokenValue(obsidian, "--modal-accent-fg"),
        modalBg: extractTokenValue(obsidian, "--modal-bg"),
        modalCard: extractTokenValue(obsidian, "--modal-card"),
      },
      {
        name: "chomp",
        accentFg: extractTokenValue(chomp, "--modal-accent-fg"),
        modalBg: extractTokenValue(chomp, "--modal-bg"),
        modalCard: extractTokenValue(chomp, "--modal-card"),
      },
    ];

    for (const t of resolvedThemeAccents) {
      expect(
        contrastRatio(t.accentFg, t.modalBg),
        `${t.name} --modal-accent-fg on --modal-bg`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(t.accentFg, t.modalCard),
        `${t.name} --modal-accent-fg on --modal-card`
      ).toBeGreaterThanOrEqual(4.5);
    }

    // settings.css 绑定 --modal-accent-fg，hover 维持 --accent-signal / --accent-key-fg
    const volLabel = extractCssRuleBlock(settingsCss, /\.vol-pct-label\s*\{[^}]*\}/);
    expect(volLabel).toContain("color: var(--modal-accent-fg);");

    const demoBtn = extractCssRuleBlock(settingsCss, /\.demo-trigger-btn\s*\{[^}]*\}/);
    expect(demoBtn).toContain("border: 1.5px dashed var(--modal-accent-fg);");
    expect(demoBtn).toContain("color: var(--modal-accent-fg);");

    const demoBtnHover = extractCssRuleBlock(settingsCss, /\.demo-trigger-btn:hover\s*\{[^}]*\}/);
    expect(demoBtnHover).toContain("background: var(--accent-signal);");
    expect(demoBtnHover).toContain("color: var(--accent-key-fg);");
  });

  it("MF-08: mint 浅壳深墨绿文字/图标反转且不污染 obsidian 暗黑壳", () => {
    const mint = extractThemeBlock("mint");
    const obsidian = extractThemeBlock("obsidian");

    expect(extractTokenValue(mint, "--shell-hint-fg")).toBe("#18241d");
    expect(extractTokenValue(mint, "--shell-hint-shadow")).toBe("none");
    expect(extractTokenValue(mint, "--mailbox-icon-fg")).toBe("#18241d");
    expect(contrastRatio("#18241d", extractTokenValue(mint, "--shell-mid"))).toBeGreaterThanOrEqual(4.5);

    expect(extractTokenValue(obsidian, "--shell-hint-fg")).toBe("#ebd7b2");
    expect(extractTokenValue(obsidian, "--mailbox-icon-fg")).toBe("#ebd7b2");
    expect(extractTokenValue(obsidian, "--shell-hint-shadow")).toBe("0 1px 2px rgba(0, 0, 0, 0.45)");
    expect(contrastRatio("#ebd7b2", extractTokenValue(obsidian, "--shell-mid"))).toBeGreaterThanOrEqual(4.5);
  });

  it("MF-09, PL-06, PL-07 & PL-08: 状态色、warm 纸辅字与 mint/braun 弹窗辅字全部达 WCAG AA", () => {
    const mint = extractThemeBlock("mint");
    const braun = extractThemeBlock("braun");
    const warmPaper = extractCssRuleBlock(tokensCss, /:root,\s*:root\[data-paper="warm"\]\s*\{[^}]*\}/);
    const settingsWarmPreview = extractCssRuleBlock(
      settingsCss,
      /#fmtPreviewBox\[data-paper-theme="warm"\]\s*\{[^}]*\}/
    );

    const dueFg = extractTokenValue(mint, "--status-due-fg");
    const doneFg = extractTokenValue(mint, "--status-done-fg");
    expect(dueFg).toBe("#a4260b");
    expect(doneFg).toBe("#156139");

    // 三套热敏纸底（含各自半透明徽章底色合成）均 >= 4.5:1 AA
    const papers = ["#f4ebd9", "#ffffff", "#ebf3ed"];
    for (const paperBg of papers) {
      const dueComp = compositeRgbaOverHex([217, 72, 38, 0.16], paperBg);
      const doneComp = compositeRgbaOverHex([39, 132, 84, 0.15], paperBg);
      expect(contrastRatioOverRgb(dueFg, dueComp)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatioOverRgb(doneFg, doneComp)).toBeGreaterThanOrEqual(4.5);
    }

    // PL-06: warm 纸 --paper-muted 同步加深至 #686056
    expect(extractTokenValue(warmPaper, "--paper-muted")).toBe("#686056");
    expect(extractTokenValue(settingsWarmPreview, "--paper-muted")).toBe("#686056");
    expect(contrastRatio("#686056", "#f4ebd9")).toBeGreaterThanOrEqual(4.5);

    // PL-08: mint / braun --modal-muted 加深后在 --modal-card 与 --modal-bg 均 >= 4.5:1 AA
    const mintMuted = extractTokenValue(mint, "--modal-muted");
    const braunMuted = extractTokenValue(braun, "--modal-muted");
    expect(mintMuted).toBe("#615a4f");
    expect(braunMuted).toBe("#5c5952");
    expect(contrastRatio(mintMuted, extractTokenValue(mint, "--modal-card"))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(mintMuted, extractTokenValue(mint, "--modal-bg"))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(braunMuted, extractTokenValue(braun, "--modal-card"))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(braunMuted, extractTokenValue(braun, "--modal-bg"))).toBeGreaterThanOrEqual(4.5);
  });
});
