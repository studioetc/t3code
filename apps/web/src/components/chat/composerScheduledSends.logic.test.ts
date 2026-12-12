import {
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  canSendAfterPause,
  scheduledSendTimeLabel,
  threadScheduledSends,
} from "./composerScheduledSends.logic";

const threadId = ThreadId.make("thread-1");

const target = { threadId, projectId: ProjectId.make("project") };

function task(id: string, overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: ScheduledTaskId.make("send-later-" + id),
    title: `Send later: ${id}`,
    prompt: `Prompt ${id}`,
    enabled: true,
    schedule: { type: "once", runAt: "2026-11-13T15:00:00.000Z" },
    projectId: ProjectId.make("project"),
    threadId,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-11-13T00:00:00.000Z",
    updatedAt: "2026-11-13T00:00:00.000Z",
    nextRunAt: "2026-11-13T15:00:00.000Z",
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...overrides,
  };
}

describe("threadScheduledSends", () => {
  it("shows only new-thread schedules for the draft project", () => {
    const fresh = task("first", { threadId: null, threadMode: "new_thread" });
    const tasks = [
      fresh,
      task("other", { threadId: null, projectId: ProjectId.make("other") }),
      task("bound"),
      task("continue", { threadId: null, threadMode: "continue" }),
    ];
    expect(
      threadScheduledSends(tasks, { ...target, threadId: null }, () => false).map((t) => t.id),
    ).toEqual([fresh.id]);
    expect(threadScheduledSends([fresh], target, () => false)).toEqual([]);
  });

  it("lists this thread's send-later tasks by ID and date, preserving late failures", () => {
    const later = task("later", {
      title: "Renamed",
      schedule: { type: "once", runAt: "2026-11-14T09:00:00.000Z" },
      nextRunAt: "2026-11-14T09:00:00.000Z",
    });
    const sooner = task("sooner", {
      schedule: { type: "once", runAt: "2026-11-13T15:15:00+01:00" },
    });
    const failed = task("failed", {
      schedule: { type: "once", runAt: "2026-11-13T14:00:00.000Z" },
      nextRunAt: null,
      lastRunStatus: "failed",
    });
    const paused = task("paused", { enabled: false, nextRunAt: null });
    const spent = task("spent", { nextRunAt: null, lastRunStatus: "succeeded" });
    const turnFailed = task("turn-failed", { nextRunAt: null, lastRunStatus: "failed" });
    const tasks = [
      later,
      task("other-thread", { threadId: ThreadId.make("thread-2") }),
      task("unbound", { threadId: null }),
      task("running", { lastRunStatus: "running" }),
      task("recurring", { schedule: { type: "interval", everyMs: 60_000 } }),
      task("agent-wake-up", { createdBy: "agent" }),
      task("settings-once", { id: ScheduledTaskId.make("ordinary-task") }),
      paused,
      spent,
      turnFailed,
      failed,
      sooner,
    ];

    const sends = threadScheduledSends(tasks, target, (id) => id === turnFailed.id);
    expect(sends.map((send) => [send.id, send.state])).toEqual([
      [failed.id, "failed"],
      [sooner.id, "waiting"],
      [paused.id, "stopped"],
      [turnFailed.id, "delivered-failure"],
      [later.id, "waiting"],
    ]);
  });

  it("blocks a retry for a message that reached the thread before its turn failed", () => {
    const failed = task("delivered", { enabled: false, nextRunAt: null, lastRunStatus: "failed" });
    const [send] = threadScheduledSends([failed], target, () => true);
    if (!send) throw new Error("Expected a failed turn");
    expect(canSendAfterPause(send, failed)).toBe(false);
  });

  it("requires the same unmodified send after pausing", () => {
    const original = task("pending");
    const [send] = threadScheduledSends([original], target, () => false);
    if (!send) throw new Error("Expected a pending send");
    const paused = { ...original, enabled: false, nextRunAt: null };
    expect(canSendAfterPause(send, paused)).toBe(true);
    expect(canSendAfterPause(send, original)).toBe(false);
    expect(canSendAfterPause(send, { ...paused, lastRunStatus: "running" })).toBe(false);
    expect(canSendAfterPause(send, { ...paused, runCount: 1 })).toBe(false);
    expect(canSendAfterPause(send, { ...paused, prompt: "changed" })).toBe(false);
    expect(canSendAfterPause(send, { ...paused, threadId: ThreadId.make("other") })).toBe(false);
  });
});

describe("scheduledSendTimeLabel", () => {
  // Local-time constructors keep the day buckets independent of the runner's zone.
  const now = new Date(2026, 10, 13, 10, 0).getTime();
  const at = (day: number, hour: number, minute = 0) =>
    new Date(2026, 10, day, hour, minute).toISOString();

  it("names the day relative to now", () => {
    expect(scheduledSendTimeLabel(at(13, 15, 15), now, "en-US")).toBe("3:15 pm");
    expect(scheduledSendTimeLabel(at(14, 9), now, "en-US")).toBe("Tomorrow 9:00 am");
    expect(scheduledSendTimeLabel(at(16, 9), now, "en-US")).toBe("Mon 9:00 am");
    expect(scheduledSendTimeLabel(at(25, 9), now, "en-US")).toBe("Nov 25, 9:00 am");
  });
});
