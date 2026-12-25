import { describe, expect, it } from "bun:test";
import { calculateCurrentStreak } from "../src/services/rankingService.js";

const now = new Date("2026-03-10T12:00:00.000Z");

describe("calculateCurrentStreak", () => {
  it("returns 0 when there are no submissions", () => {
    expect(calculateCurrentStreak([], now)).toBe(0);
  });

  it("counts consecutive days ending today and deduplicates multiple submissions per day", () => {
    const dates = [
      new Date("2026-03-10T08:00:00.000Z"),
      new Date("2026-03-10T10:30:00.000Z"),
      new Date("2026-03-09T15:00:00.000Z"),
      new Date("2026-03-08T01:00:00.000Z"),
      new Date("2026-03-06T20:00:00.000Z"), // gap on Mar 7
    ];
    expect(calculateCurrentStreak(dates, now)).toBe(3);
  });

  it("counts streak ending yesterday", () => {
    const dates = [
      new Date("2026-03-09T18:00:00.000Z"),
      new Date("2026-03-08T18:00:00.000Z"),
    ];
    expect(calculateCurrentStreak(dates, now)).toBe(2);
  });

  it("returns 0 when last submission was two or more days ago", () => {
    const dates = [new Date("2026-03-08T23:59:59.000Z")];
    expect(calculateCurrentStreak(dates, now)).toBe(0);
  });
});
