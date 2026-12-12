import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { previewThreads } from "../threadRowPreviewThreads.ts";
// Through the entry apps import, which evaluates threadListV2.ts before threadList.ts.
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  partitionThreadList,
} from "./threadList.ts";

const NOW = "2026-06-02T00:00:00.000Z";
const [pinned, active, working, settledOpen, settledOther] = previewThreads({
  environmentId: EnvironmentId.make("environment-1"),
  providerInstanceId: ProviderInstanceId.make("codex"),
  now: Date.parse(NOW),
  random: null,
}).map((sample) => ({ ...sample.thread, pinnedAt: null, settledOverride: null }));

describe("buildThreadListV2Items", () => {
  it("starts each shelf where its rows begin and keeps the open thread under a collapsed one", () => {
    const threads = [
      { ...settledOther!, settledOverride: "settled" as const },
      working!,
      active!,
      { ...settledOpen!, settledOverride: "settled" as const },
      { ...pinned!, pinnedAt: "2026-06-01T00:00:00.000Z" },
    ];
    const layout = buildThreadListV2Items({
      threads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      workingShelfEnabled: true,
      isWorking: (thread) => thread.id === working!.id,
      workingShelfExpanded: true,
      settledShelfExpanded: false,
      selectedThreadKey: `${settledOpen!.environmentId}:${settledOpen!.id}`,
    });

    expect(layout.items.map((item) => [item.thread.id, item.variant, item.pinned])).toEqual([
      [pinned!.id, "card", true],
      [active!.id, "card", false],
      [working!.id, "card", false],
      [settledOpen!.id, "slim", false],
    ]);
    expect(layout).toMatchObject({
      workingCount: 1,
      workingShelfHeaderIndex: 2,
      snoozedShelfHeaderIndex: null,
      settledCount: 2,
      settledShelfHeaderIndex: 3,
    });

    const rows = buildThreadListV2ListItems({
      ...layout,
      pendingTasks: [],
      workingShelfExpanded: true,
      settledShelfExpanded: false,
    });
    expect(rows.map((row) => (row.type === "v2-thread" ? row.item.thread.id : row.type))).toEqual([
      pinned!.id,
      active!.id,
      "v2-working-shelf",
      working!.id,
      "v2-settled-shelf",
      settledOpen!.id,
    ]);
  });
});

describe("partitionThreadList Active order by last sent message", () => {
  const at = (hour: number) => `2026-06-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const shell = (
    id: string,
    hour: number,
    overrides: Partial<NonNullable<typeof active>> = {},
  ) => ({
    ...active!,
    id: ThreadId.make(id),
    createdAt: at(hour),
    updatedAt: at(hour),
    latestUserMessageAt: at(hour),
    latestUserAuthoredMessageAt: at(hour),
    latestRun: null,
    runtime: null,
    activeOrderKey: null,
    unsettledAt: null,
    group: null,
    ...overrides,
  });
  // The agent wakes the older thread and its run completes; the user wrote nothing new.
  const agentRun = {
    latestUserMessageAt: at(9),
    updatedAt: at(10),
    latestRun: {
      runId: RunId.make("run:wake"),
      status: "completed" as const,
      requestedAt: at(9),
      startedAt: at(9),
      completedAt: at(10),
      assistantMessageId: null,
    },
  };
  const activeIds = (
    threads: ReadonlyArray<ReturnType<typeof shell>>,
    options: { readonly sortActiveBySend: boolean; readonly workingShelfEnabled: boolean },
  ) =>
    partitionThreadList({
      threads,
      now: NOW,
      ...options,
      isWorking: () => false,
      inboxReturnAt: (thread) =>
        thread.latestRun?.completedAt ? Date.parse(thread.latestRun.completedAt) : undefined,
    }).activeThreads.map((thread) => thread.id);

  it.each([false, true])("moves a thread only for a user reply (Working %s)", (working) => {
    const newer = shell("newer", 5);
    const replied = [shell("older", 1, { latestUserAuthoredMessageAt: at(9) }), newer];
    const woken = [shell("older", 1, agentRun), newer];
    const lastSent = { sortActiveBySend: true, workingShelfEnabled: working };
    expect(activeIds(replied, lastSent)).toEqual(["older", "newer"]);
    expect(activeIds(woken, lastSent)).toEqual(["newer", "older"]);
    // Default keeps upstream order: a reply never moves a thread, and with Working on a return does.
    const upstream = { sortActiveBySend: false, workingShelfEnabled: working };
    expect(activeIds(replied, upstream)).toEqual(["newer", "older"]);
    expect(activeIds(woken, upstream)).toEqual(working ? ["older", "newer"] : ["newer", "older"]);
  });

  it("keeps a group in Active at its last sent member while a member runs", () => {
    const group = { id: "group-1", name: "Group" };
    const threads = [
      shell("member-1", 1, { group, ...agentRun }),
      shell("member-2", 2, { group }),
      shell("loose", 5),
    ];
    const ids = partitionThreadList({
      threads,
      now: NOW,
      sortActiveBySend: true,
      workingShelfEnabled: true,
      isWorking: (thread) => thread.id === "member-1",
    }).activeThreads.map((thread) => thread.id);
    expect(ids).toEqual(["loose", "member-2", "member-1"]);
  });
});
