import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  draftStillHoldsScheduledPrompt,
  parseSendLaterLocalInput,
  sendLaterPresetTime,
  sendLaterTitle,
} from "./sendLater.logic";

// Built from local fields so the cases hold in any time zone.
const now = new Date(2026, 10, 13, 15, 10, 42, 500);

describe("sendLaterPresetTime", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps elapsed time when the clock falls back", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const before = new Date("2026-11-01T08:59:42Z");
    expect(sendLaterPresetTime("5m", before).toISOString()).toBe("2026-11-01T09:04:00.000Z");
  });
  it.each([
    ["5m", new Date(2026, 10, 13, 15, 15)],
    ["15m", new Date(2026, 10, 13, 15, 25)],
    ["1h", new Date(2026, 10, 13, 16, 10)],
    ["tomorrow-9", new Date(2026, 10, 14, 9, 0)],
  ] as const)("%s", (id, expected) => {
    expect(sendLaterPresetTime(id, now).getTime()).toBe(expected.getTime());
  });
});

describe("parseSendLaterLocalInput", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads a future local time", () => {
    expect(parseSendLaterLocalInput("2026-11-13T18:30", now)).toEqual({
      runAt: new Date(2026, 10, 13, 18, 30),
    });
  });

  it.each([
    ["", "incomplete"],
    ["not a date", "incomplete"],
    ["2026-11-13T15:00", "past"],
  ])("rejects %j as %s", (value, problem) => {
    expect(parseSendLaterLocalInput(value, now)).toEqual({ problem });
  });

  it("rejects a time skipped by daylight saving", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(parseSendLaterLocalInput("2027-03-14T02:30", new Date("2027-03-01T00:00Z"))).toEqual({
      problem: "skipped",
    });
  });
});

describe("draftStillHoldsScheduledPrompt", () => {
  it.each([
    ["check the build", true],
    ["  check the build\n", false],
    ["check the build and deploy", false],
    ["", false],
    [undefined, false],
  ])("draft %j", (draftPrompt, expected) => {
    expect(draftStillHoldsScheduledPrompt(draftPrompt, "check the build")).toBe(expected);
  });
});

describe("sendLaterTitle", () => {
  it("keeps compact titles on one line and preserves full Unicode characters", () => {
    expect(sendLaterTitle("  hello\n world ")).toBe("Send later: hello world");
    const head = "a".repeat(39) + "🌈";
    expect(sendLaterTitle(head + "b")).toBe(`Send later: ${head}…`);
  });
});
