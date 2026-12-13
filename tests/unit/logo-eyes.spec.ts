import { describe, expect, it } from "vitest";
import {
  renderLogoEyesSvg,
  type LogoEyeExpression,
} from "../../src/renderer/common/logo-eyes";

const ALL_EXPRESSIONS: readonly LogoEyeExpression[] = [
  "idle",
  "typing",
  "happy",
  "due",
  "wink",
  "thinking",
  "surprised",
  "sleep",
];

describe("Logo C 双柱瞳 8 种动态表情 SVG 引擎", () => {
  it("renders valid pure SVG for all 8 expressions with left white & right signal-orange gradient", () => {
    for (const expr of ALL_EXPRESSIONS) {
      const svg = renderLogoEyesSvg(expr, { withFrame: true, idPrefix: `t-${expr}` });
      expect(svg).toContain("<svg");
      expect(svg).toContain("</svg>");
      expect(svg).toContain("#ffffff");
      expect(svg).toContain("#ff5b2e");
      expect(svg).toContain(`id="t-${expr}-grad"`);
    }
  });

  it("supports frameless mode for inline Dynamic Island capsule embedding", () => {
    const withFrame = renderLogoEyesSvg("idle", { withFrame: true, idPrefix: "f1" });
    const frameless = renderLogoEyesSvg("idle", { withFrame: false, idPrefix: "f2" });
    expect(withFrame).toContain('rx="28"');
    expect(frameless).not.toContain('rx="28"');
  });
});
