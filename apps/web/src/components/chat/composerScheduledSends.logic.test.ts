import {
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { scheduledSendTimeLabel, threadScheduledSends } from "./composerScheduledSends.logic";

const threadId = ThreadId.make("thread-1");

function task(id: string, overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: ScheduledTaskId.make(id),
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
  it("lists this thread's send-later tasks soonest first and picks out spent ones", () => {
    const later = task("later", {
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
      task("settings-once", { title: "Check the deploy" }),
      paused,
      spent,
      turnFailed,
      failed,
      sooner,
    ];

    const sends = threadScheduledSends(tasks, threadId, (id) => id === turnFailed.id);
    expect(sends.visible.map((send) => [send.id, send.state])).toEqual([
      [failed.id, "failed"],
      [sooner.id, "waiting"],
      [paused.id, "stopped"],
      [later.id, "waiting"],
    ]);
    expect(sends.spent.map((send) => send.id)).toEqual([spent.id, turnFailed.id]);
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
