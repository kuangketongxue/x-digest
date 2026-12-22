import { describe, expect, it } from "vitest";
import { dayKey, dayLabel, dayRange, shiftDay, timeLabel } from "../src/shared/day";

describe("day bucket", () => {
  it("北京时间 00:00 对应 UTC 前一天 16:00", () => {
    const { start, end } = dayRange("2026-12-22");
    expect(new Date(start).toISOString()).toBe("2026-12-21T16:00:00.000Z");
    expect(new Date(end).toISOString()).toBe("2026-12-22T16:00:00.000Z");
    expect(end - start).toBe(24 * 3600 * 1000);
  });

  it("dayKey 按东八区切日", () => {
    expect(dayKey(new Date("2026-12-22T15:59:59Z"))).toBe("2026-12-22");
    expect(dayKey(new Date("2026-12-22T16:00:00Z"))).toBe("2026-12-23");
  });

  it("shiftDay 跨月跨年", () => {
    expect(shiftDay("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("标签", () => {
    expect(dayLabel("2026-12-22")).toBe("周二");
    expect(timeLabel("2026-12-22T00:05:00.000Z")).toBe("08:05");
  });
});
