// TRACK-1-FIX — tests for model-visibility helpers (credits +
// connections pages): non-owners never see a real model/provider name,
// owners see the real names, and usage totals are preserved exactly.
import { describe, test, expect } from "bun:test";
import {
  SELENA_DISPLAY_NAME,
  visibleModelName,
  visibleUsageModels,
} from "./model-visibility";

describe("TRACK-1-FIX model-visibility", () => {
  test("owner sees the real model name; non-owner sees Selena only", () => {
    expect(visibleModelName("test/deepseek-r1", true)).toBe("test/deepseek-r1");
    expect(visibleModelName("test/deepseek-r1", false)).toBe(SELENA_DISPLAY_NAME);
    expect(SELENA_DISPLAY_NAME).toBe("سيلينا");
  });

  test("empty/blank name: owner sees an honest dash, non-owner still Selena", () => {
    expect(visibleModelName("", true)).toBe("—");
    expect(visibleModelName(null, true)).toBe("—");
    expect(visibleModelName(undefined, true)).toBe("—");
    expect(visibleModelName("   ", true)).toBe("—");
    expect(visibleModelName("", false)).toBe(SELENA_DISPLAY_NAME);
    expect(visibleModelName(null, false)).toBe(SELENA_DISPLAY_NAME);
  });

  test("provider names follow the same rule (no family names leak)", () => {
    expect(visibleModelName("openrouter", true)).toBe("openrouter");
    expect(visibleModelName("openrouter", false)).toBe(SELENA_DISPLAY_NAME);
  });

  test("usage breakdown: owner keeps one row per model, unchanged", () => {
    const rows = [
      { model: "test/model-a", tokens: 100, cost: 1.5, calls: 3 },
      { model: "test/model-b", tokens: 200, cost: 2.5, calls: 7 },
    ];
    expect(visibleUsageModels(rows, true)).toEqual(rows);
  });

  test("usage breakdown: non-owner gets ONE aggregated Selena row with exact totals", () => {
    const rows = [
      { model: "test/model-a", tokens: 100, cost: 1.5, calls: 3 },
      { model: "test/model-b", tokens: 200, cost: 2.5, calls: 7 },
    ];
    const out = visibleUsageModels(rows, false);
    expect(out).toEqual([{ model: "سيلينا", tokens: 300, cost: 4, calls: 10 }]);
    // No real model id survives in the non-owner view.
    expect(JSON.stringify(out)).not.toContain("test/model-a");
    expect(JSON.stringify(out)).not.toContain("test/model-b");
  });

  test("usage breakdown: empty input stays empty for both roles", () => {
    expect(visibleUsageModels([], true)).toEqual([]);
    expect(visibleUsageModels([], false)).toEqual([]);
  });
});
