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

describe("P1-T01: 90s Retro Pixel OS 唯一 5 色板与三大核心部件像素 DOM/CSS 基线契约", () => {
  const tokensCss = readWorkspaceFile("src/renderer/common/tokens.css");
  const islandCss = readWorkspaceFile("src/renderer/island/island.css");
  const islandHtml = readWorkspaceFile("src/renderer/island/index.html");
  const typewriterCss = readWorkspaceFile("src/renderer/typewriter/typewriter.css");
  const typewriterHtml = readWorkspaceFile("src/renderer/typewriter/index.html");
  const mailboxCss = readWorkspaceFile("src/renderer/mailbox/mailbox.css");
  const mailboxHtml = readWorkspaceFile("src/renderer/mailbox/index.html");

  describe("1. tokens.css 唯一 90s Retro Pixel OS 5 色板与热敏纸变量", () => {
    it("完整定义唯一 90s 5 色板、硬切像素阴影及全套兼容语义变量", () => {
      expect(tokensCss).toMatch(
        /:root,\s*:root\[data-theme="mint"\],\s*:root\[data-theme="braun"\],\s*:root\[data-theme="obsidian"\],\s*:root\[data-theme="chomp"\]/
      );

      const requiredRetroTokens: Record<string, string> = {
        "--retro-ink": "#1e1b3a",
        "--retro-purple": "#6352ab",
        "--retro-cream": "#f6f0d6",
        "--retro-cream-card": "#fffbe9",
        "--retro-beige": "#e3dcc2",
        "--retro-teal": "#34b8a8",
        "--retro-orange": "#f58434",
        "--pixel-shadow-sm": "2px 2px 0 #1e1b3a",
        "--pixel-shadow-md": "4px 4px 0 #1e1b3a",
        "--pixel-shadow-lg": "6px 6px 0 #1e1b3a",
      };

      for (const [token, val] of Object.entries(requiredRetroTokens)) {
        expect(tokensCss, `missing retro token ${token}: ${val}`).toContain(
          `${token}: ${val};`
        );
      }

      const requiredSemanticVars = [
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
        "--robot-screen-bg",
        "--robot-screen-border",
        "--crt-scanline",
        "--turing-corner",
      ];

      for (const token of requiredSemanticVars) {
        expect(tokensCss, `missing semantic token ${token}`).toMatch(
          new RegExp(`${token}\\s*:`)
        );
      }
    });

    it("完整定义 data-paper='warm|pure|mint' 热敏纸变量与 90s 像素便签类", () => {
      expect(tokensCss).toMatch(/:root,\s*:root\[data-paper="warm"\]/);
      expect(tokensCss).toMatch(/:root\[data-paper="pure"\]/);
      expect(tokensCss).toMatch(/:root\[data-paper="mint"\]/);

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

      const paperBlock = extractCssRuleBlock(
        tokensCss,
        /\.rcp-paper,\s*\.receipt\s*\{[^}]*\}/
      );
      expect(paperBlock).toContain("width: 264px;");
      expect(paperBlock).toContain("border: 2px solid var(--retro-ink);");
      expect(paperBlock).toContain("box-shadow: var(--pixel-shadow-md);");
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

  describe("3. 部件一：90s 复古像素小窗终端 TODO.EXE 几何不变量、三归零红线与 P0 锚点兼容", () => {
    it("满足 236×44 -> 328×48px 激活态、302px 出纸槽 > 264px 单票宽与 Win95 复古紫硬框", () => {
      const islandShell = extractCssRuleBlock(islandCss, /\.dynamic-island\s*\{[^}]*\}/);
      expect(islandShell).toContain("width: 236px;");
      expect(islandShell).toContain("height: 44px;");
      expect(islandShell).toContain("border-radius: 3px;");
      expect(islandShell).toContain("background: var(--retro-purple);");
      expect(islandShell).toContain("border: 2px solid var(--retro-ink);");
      expect(islandShell).toContain("box-shadow: var(--pixel-shadow-md);");

      expect(islandCss).toMatch(
        /\.dynamic-island\.active[\s\S]*?width:\s*328px;[\s\S]*?height:\s*48px;/
      );
      expect(islandCss).toMatch(/#islandSlot,\s*\.island-slot-bar\s*\{[\s\S]*?width:\s*210px;/);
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

    it("#imeInput 直挂 body、保留全部 P0 DOM IDs 与像素小窗装饰钮，隐藏态暂停眨眼动画", () => {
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
        'class="island-screen"',
        'class="island-led-ring"',
        'id="islandFace"',
        'class="island-face-svg"',
        'class="island-eq"',
        'class="island-win-btns"',
      ]) {
        expect(islandHtml, `island HTML missing ${hook}`).toContain(hook);
      }

      expect(islandCss).toMatch(
        /#islandRoot:not\(\.is-open\):not\(\.visible\)\s+\.island-eyes-blink\s*\{[\s\S]*?animation-play-state:\s*paused;/
      );
    });
  });

  describe("4. 部件二：90s 复古米灰方形像素机械键盘 584px 外壳与 5 行 41 键契约", () => {
    it("满足 584px 米灰方形机身、38×35px 方形像素键帽 (border-radius: 3px)、72px 宽键、206px 空格与 translateY(3.5px)", () => {
      expect(typewriterCss).toMatch(/translate\(-50%,\s*112%\)/);
      expect(typewriterCss).toMatch(/translate\(-50%,\s*0%\)/);

      const chassis = extractCssRuleBlock(typewriterCss, /#typewriterBody,\s*\.tw-chassis\s*\{[^}]*\}/);
      expect(chassis).toContain("width: 584px;");
      expect(chassis).toContain("border-radius: 4px 4px 0 0;");
      expect(chassis).toContain("background: var(--retro-beige);");
      expect(chassis).toContain("border: 2px solid var(--retro-ink);");
      expect(chassis).toContain("box-shadow: var(--typewriter-shadow);");

      const key = extractCssRuleBlock(typewriterCss, /\.tw-key\s*\{[^}]*\}/);
      expect(key).toContain("width: 38px;");
      expect(key).toContain("height: 35px;");
      expect(key).toContain("border-radius: 3px;");
      expect(key).not.toContain("border-radius: 50%");
      expect(key).toContain("border: 2px solid var(--retro-ink);");
      expect(key).toContain("0 4px 0 var(--retro-ink)");

      expect(typewriterCss).toMatch(/\.tw-key\.wide\s*\{[\s\S]*?min-width:\s*72px;/);
      expect(typewriterCss).toMatch(/\.tw-key\.space\s*\{[\s\S]*?width:\s*206px;/);
      expect(typewriterCss).toMatch(/\.tw-key\.pressed,\s*\.tw-key\.is-pressed\s*\{[\s\S]*?transform:\s*translateY\(3\.5px\);/);
      expect(typewriterCss).toMatch(/\.tw-key\.teal[\s\S]*?background:\s*var\(--retro-teal\);/);
      expect(typewriterCss).toMatch(/\.tw-key\.accent\s*\{[\s\S]*?background:\s*var\(--retro-orange\);/);
    });

    it("包含完整 5 行 41 键方形键帽与全部 data-code / data-action / data-value 钩子", () => {
      for (const hook of [
        'id="typewriterRoot"',
        'id="typewriterBody"',
        "data-hit-solid",
        'id="twLastCode"',
        "RETRO KEYBOARD · 90s PIXEL OS",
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

      expect(requiredCodes.length).toBe(41);
      for (const code of requiredCodes) {
        expect(typewriterHtml, `typewriter HTML missing key ${code}`).toContain(
          `data-code="${code}"`
        );
      }
    });
  });

  describe("5. 部件三：96×88px 透明三段式复古 CRT 电脑邮箱、248/238/232 几何闭环与零抽屉红线", () => {
    it("满足 96×88px 透明无框阶梯剪影、74×54px 显示器 / 44×5px 颈部 / 96×24px 主机箱、22px 齿轮钮与 0px 轴纸对齐", () => {
      expect(mailboxCss).toMatch(/\.mailbox-orb\s*\{[\s\S]*?width:\s*96px;[\s\S]*?height:\s*88px;[\s\S]*?background:\s*transparent;/);
      expect(mailboxCss).toMatch(/\.crt-monitor\s*\{[\s\S]*?width:\s*74px;[\s\S]*?height:\s*54px;/);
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
      expect(basketActive).toContain("border: 2px solid var(--retro-ink);");
      expect(basketActive).toContain("padding: 0 3px;");

      expect(mailboxCss).toMatch(/\.mb-exit-slot\s*\{[\s\S]*?width:\s*238px;[\s\S]*?height:\s*4px;/);
      expect(mailboxCss).toMatch(/\.mb-roll-stage\s*\{[\s\S]*?width:\s*298px;/);
      expect(mailboxCss).toMatch(/\.paper-left-tabs\s*\{[\s\S]*?width:\s*48px;/);
      expect(mailboxCss).toMatch(/\.continuous-paper\s*\{[\s\S]*?width:\s*232px;/);

      // 横向像素级闭合与 0px 中心线对齐算式校验（248 - 2*2 - 2*3 = 238px）
      const basketOuter = 248;
      const basketBorder = 2;
      const basketPadding = 3;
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

    it("支持 .align-left 镜像与 .spit-up 向上吐纸，禁用 flex: 1 与侧边栏抽屉，并保持穿透与隐藏态动画暂停红线", () => {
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

      // 隐藏态动画暂停红线（降低待机 CPU/GPU 占用）
      expect(mailboxCss).toContain("animation-play-state: paused;");

      // 统一色板：.mailbox-orb.active 使用 --brass-glow / --retro-ink 变量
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

describe("P4-T04: 90s Retro Pixel OS 对比度校验与动效曲线冻结契约", () => {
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

  it("90s 复古像素 5 色板核心前景/背景对满足 WCAG 2.1 AA 基准，且 settings.css 绑定语义变量", () => {
    // 主墨色 #1e1b3a 在奶油纸面 / 米灰机壳 / 复古青绿 / 复古暖橘上均 >= 4.5:1 AA
    expect(contrastRatio("#1e1b3a", "#fffbe9")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#1e1b3a", "#f6f0d6")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#1e1b3a", "#e3dcc2")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#1e1b3a", "#34b8a8")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#1e1b3a", "#f58434")).toBeGreaterThanOrEqual(4.5);
    // 奶油标题字 #fffbe9 在复古紫标题栏 #6352ab 上 >= 4.5:1 AA
    expect(contrastRatio("#fffbe9", "#6352ab")).toBeGreaterThanOrEqual(4.5);
    // 辅助深紫 #4d3e8f 在奶油底 #f6f0d6 / #fffbe9 上 >= 4.5:1 AA
    expect(contrastRatio("#4d3e8f", "#f6f0d6")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#4d3e8f", "#fffbe9")).toBeGreaterThanOrEqual(4.5);

    expect(tokensCss).toContain("--retro-ink: #1e1b3a;");
    expect(tokensCss).toContain("--retro-purple: #6352ab;");

    const volLabel = extractCssRuleBlock(settingsCss, /\.vol-pct-label\s*\{[^}]*\}/);
    expect(volLabel).toContain("color: var(--modal-accent-fg);");

    const demoBtnHover = extractCssRuleBlock(settingsCss, /\.demo-trigger-btn:hover\s*\{[^}]*\}/);
    expect(demoBtnHover).toContain("background: var(--accent-signal);");
    expect(demoBtnHover).toContain("color: var(--accent-key-fg);");
  });
});
