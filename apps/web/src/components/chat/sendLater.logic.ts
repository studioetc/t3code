import { toDateTimeLocalValue } from "../settings/scheduledTasksSettings.logic";

export type SendLaterPresetId = "5m" | "15m" | "1h" | "tomorrow-9";

export const SEND_LATER_PRESETS: ReadonlyArray<{
  readonly id: SendLaterPresetId;
  readonly label: string;
}> = [
  { id: "5m", label: "In 5 minutes" },
  { id: "15m", label: "In 15 minutes" },
  { id: "1h", label: "In 1 hour" },
  { id: "tomorrow-9", label: "Tomorrow at 9:00" },
];

const PRESET_OFFSET_MS: Record<Exclude<SendLaterPresetId, "tomorrow-9">, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
};

/** Relative presets land on a whole minute so the confirmation matches the run time. */
export function sendLaterPresetTime(id: SendLaterPresetId, now: Date): Date {
  if (id === "tomorrow-9") {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  }
  const runAt = new Date(now.getTime() + PRESET_OFFSET_MS[id]);
  runAt.setSeconds(0, 0);
  return runAt;
}

export type SendLaterLocalInput =
  | { readonly runAt: Date }
  | { readonly problem: "incomplete" | "skipped" | "past" };

/**
 * Reads a `datetime-local` value as local time. It must name a time that exists here (not one
 * skipped by a daylight saving change) and is in the future.
 */
export function parseSendLaterLocalInput(value: string, now: Date): SendLaterLocalInput {
  if (!value) return { problem: "incomplete" };
  const runAt = new Date(value);
  if (Number.isNaN(runAt.getTime())) return { problem: "incomplete" };
  if (toDateTimeLocalValue(runAt) !== value) return { problem: "skipped" };
  return runAt.getTime() > now.getTime() ? { runAt } : { problem: "past" };
}

/** Clearing after a save must keep anything typed while it was saving. */
export function draftStillHoldsScheduledPrompt(
  draftPrompt: string | undefined,
  scheduledPrompt: string,
): boolean {
  return (draftPrompt ?? "").trim() === scheduledPrompt;
}

const TITLE_PROMPT_CHARS = 40;

/** Marks a scheduled task as a composer send later; the strip only lists tasks with it. */
export const SEND_LATER_TITLE_PREFIX = "Send later: ";

export function sendLaterTitle(prompt: string): string {
  const text = prompt.replace(/\s+/g, " ").trim();
  const head =
    text.length > TITLE_PROMPT_CHARS ? `${text.slice(0, TITLE_PROMPT_CHARS).trimEnd()}…` : text;
  return `${SEND_LATER_TITLE_PREFIX}${head}`;
}
