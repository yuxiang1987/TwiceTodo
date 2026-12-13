import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");
const tokensCss = readFileSync(
  path.join(ROOT, "src", "renderer", "common", "tokens.css"),
  "utf8"
);
const islandHtml = readFileSync(
  path.join(ROOT, "src", "renderer", "island", "index.html"),
  "utf8"
);
const islandCss = readFileSync(
  path.join(ROOT, "src", "renderer", "island", "island.css"),
  "utf8"
);
const settingsHtml = readFileSync(
  path.join(ROOT, "src", "renderer", "settings", "index.html"),
  "utf8"
);
const settingsCss = readFileSync(
  path.join(ROOT, "src", "renderer", "settings", "settings.css"),
  "utf8"
);

describe("VisionOS 液态光环单灵动岛 + Logo C 双柱瞳 UI 基线契约", () => {
  it("tokens.css 定义深空黑曜石、信号橙 #ff5b2e 与冰川青 #38bdf8 统一色板", () => {
    expect(tokensCss).toContain("--retro-orange: #ff5b2e;");
    expect(tokensCss).toContain("--retro-teal: #38bdf8;");
    expect(tokensCss).toContain("--paper-bg: #121622;");
    expect(tokensCss).toContain("--modal-bg: #0c0f17;");
  });

  it("island.html 保留 #imeInput 直挂 body、Logo C 动态眼槽位、收件箱与实时活动提醒容器", () => {
    expect(islandHtml).toContain('id="imeInput"');
    expect(islandHtml).toContain('id="islandRoot"');
    expect(islandHtml).toContain('id="islandCapsule"');
    expect(islandHtml).toContain('id="islandEyeHost"');
    expect(islandHtml).toContain('id="btnIslandInbox"');
    expect(islandHtml).toContain('id="btnIslandSettings"');
    expect(islandHtml).toContain('id="islandDueBar"');
    expect(islandHtml).toContain('id="feederViewport"');
    expect(islandHtml).toContain('id="inboxViewport"');
  });

  it("island.css 包含旋转液态流光环、严格三归零关闭态与 65vh 视口上限", () => {
    expect(islandCss).toContain("@property --a");
    expect(islandCss).toContain("spinLiquidRing");
    expect(islandCss).toContain("max-height: 0;");
    expect(islandCss).toContain("max-height: 65vh;");
    expect(islandCss).toContain("#islandRoot:not(.is-open) .logo-eyes-blink");
  });

  it("settings 窗口采用黑曜石深色磨砂风格与品牌头部图标", () => {
    expect(settingsHtml).toContain("TwiceTodo · 设置");
    expect(settingsHtml).toContain("../common/brand-icon.svg");
    expect(settingsCss).toContain("border-radius: 20.5px;");
  });
});
