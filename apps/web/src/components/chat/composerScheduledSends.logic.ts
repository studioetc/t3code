import type { ScheduledTask, ThreadId } from "@t3tools/contracts";

import { SEND_LATER_TITLE_PREFIX } from "./sendLater.logic";

export type ScheduledSend = ScheduledTask & {
  readonly schedule: Extract<ScheduledTask["schedule"], { type: "once" }>;
};

/** `stopped` sends did not run, such as one paused after its run failed to start. */
export type ScheduledSendState = "waiting" | "failed" | "stopped";

export type VisibleScheduledSend = ScheduledSend & { readonly state: ScheduledSendState };

export interface ThreadScheduledSends {
  /** Soonest first, including sends that need a retry or dismissal. */
  readonly visible: ReadonlyArray<VisibleScheduledSend>;
  /** Delivered and done. The server keeps spent one-off tasks, so the client removes them. */
  readonly spent: ReadonlyArray<ScheduledSend>;
}

/**
 * The composer's send-later tasks bound to this thread. A one-off task's `nextRunAt` clears once
 * it has run or is paused. Agent wake-ups and other one-off tasks are left alone.
 * `isDelivered` says whether the thread holds the task's message: the server marks a delivered
 * send failed when its turn fails, and retrying that would post the message twice.
 */
export function threadScheduledSends(
  tasks: ReadonlyArray<ScheduledTask>,
  threadId: ThreadId,
  isDelivered: (id: ScheduledTask["id"]) => boolean,
): ThreadScheduledSends {
  const visible: VisibleScheduledSend[] = [];
  const spent: ScheduledSend[] = [];
  for (const task of tasks) {
    if (
      task.threadId !== threadId ||
      task.schedule.type !== "once" ||
      task.createdBy !== "user" ||
      !task.title.startsWith(SEND_LATER_TITLE_PREFIX)
    ) {
      continue;
    }
    if (task.lastRunStatus === "running") continue;
    const send: ScheduledSend = { ...task, schedule: task.schedule };
    if (task.nextRunAt !== null) visible.push({ ...send, state: "waiting" });
    else if (
      task.lastRunStatus === "succeeded" ||
      (task.lastRunStatus === "failed" && isDelivered(task.id))
    )
      spent.push(send);
    else visible.push({ ...send, state: task.lastRunStatus === "failed" ? "failed" : "stopped" });
  }
  visible.sort((a, b) => Date.parse(a.schedule.runAt) - Date.parse(b.schedule.runAt));
  return { visible, spent };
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
export function scheduledSendTimeLabel(runAt: string, nowMs: number, locale?: string): string {
  const at = new Date(runAt);
  const time = sendClockTime(at, locale);
  const days = localDayNumber(at) - localDayNumber(new Date(nowMs));
  if (days === 0) return time;
  if (days === 1) return `Tomorrow ${time}`;
  if (days > 1 && days < 7) {
    return `${new Intl.DateTimeFormat(locale, { weekday: "short" }).format(at)} ${time}`;
  }
  return `${new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at)}, ${time}`;
}
