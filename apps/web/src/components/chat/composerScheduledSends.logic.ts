import type { ScheduledTask, ProjectId, ThreadId } from "@t3tools/contracts";

import { msg } from "gt-react";
import { m, type MessageResolver } from "../../i18n/messages";
import { SEND_LATER_ID_PREFIX } from "./sendLater.logic";

export type ScheduledSend = ScheduledTask & {
  readonly schedule: Extract<ScheduledTask["schedule"], { type: "once" }>;
};

/** `stopped` sends did not run, such as one paused after its run failed to start. */
export type ScheduledSendState = "waiting" | "failed" | "stopped" | "delivered-failure";

export type VisibleScheduledSend = ScheduledSend & { readonly state: ScheduledSendState };

// A dispatch may succeed before the provider fails. Keep task history on the server,
// and never offer a second send when the message is already in the thread.
export function threadScheduledSends(
  tasks: ReadonlyArray<ScheduledTask>,
  target: { readonly threadId: ThreadId | null; readonly projectId: ProjectId },
  isDelivered: (id: ScheduledTask["id"]) => boolean,
): ReadonlyArray<VisibleScheduledSend> {
  const visible: VisibleScheduledSend[] = [];
  for (const task of tasks) {
    if (
      task.threadId !== target.threadId ||
      task.projectId !== target.projectId ||
      (target.threadId === null &&
        task.threadMode !== undefined &&
        task.threadMode !== "new_thread") ||
      task.schedule.type !== "once" ||
      task.createdBy !== "user" ||
      !task.id.startsWith(SEND_LATER_ID_PREFIX)
    ) {
      continue;
    }
    if (task.lastRunStatus === "running") continue;
    const send: ScheduledSend = { ...task, schedule: task.schedule };
    if (task.nextRunAt !== null) visible.push({ ...send, state: "waiting" });
    else if (task.lastRunStatus === "failed")
      visible.push({ ...send, state: isDelivered(task.id) ? "delivered-failure" : "failed" });
    else if (task.lastRunStatus === "never") visible.push({ ...send, state: "stopped" });
  }
  visible.sort((a, b) => Date.parse(a.schedule.runAt) - Date.parse(b.schedule.runAt));
  return visible;
}

// Pausing re-reads the task. A stale row must not dispatch a different or already-run message.
export function canSendAfterPause(send: VisibleScheduledSend, paused: ScheduledTask): boolean {
  return (
    send.state !== "delivered-failure" &&
    !paused.enabled &&
    paused.id === send.id &&
    paused.createdAt === send.createdAt &&
    paused.threadId === send.threadId &&
    paused.projectId === send.projectId &&
    paused.threadMode === send.threadMode &&
    paused.threadMode === send.threadMode &&
    paused.gateScript === send.gateScript &&
    paused.prompt === send.prompt &&
    paused.schedule.type === "once" &&
    paused.schedule.runAt === send.schedule.runAt &&
    paused.lastRunAt === send.lastRunAt &&
    paused.runCount === send.runCount &&
    paused.lastRunStatus === send.lastRunStatus
  );
}

const DAY_MS = 86_400_000;

function localDayNumber(date: Date) {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

/** "3:15 pm" in local time, with a lowercase meridiem where the locale uses one. */
export function sendClockTime(at: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" })
    .format(at)
    .replace(/\s?([AP])\.?M\.?$/i, (_match, meridiem: string) => ` ${meridiem.toLowerCase()}m`);
}

/** "3:15 pm", "Tomorrow 9:00 am", "Fri 9:00 am", or "Nov 20, 9:00 am", in local time. */
export function scheduledSendTimeLabel(
  runAt: string,
  nowMs: number,
  locale?: string,
  resolve: MessageResolver = m,
): string {
  const at = new Date(runAt);
  const time = sendClockTime(at, locale);
  const days = localDayNumber(at) - localDayNumber(new Date(nowMs));
  if (days === 0) return time;
  if (days === 1) return resolve(msg`Tomorrow ${{ time }}`);
  if (days > 1 && days < 7) {
    return `${new Intl.DateTimeFormat(locale, { weekday: "short" }).format(at)} ${time}`;
  }
  return `${new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at)}, ${time}`;
}
