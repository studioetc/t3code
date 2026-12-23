import { msg } from "gt-react";
import { m } from "../../i18n/messages";
import { toDateTimeLocalValue } from "../settings/scheduledTasksSettings.logic";

export type SendLaterPresetId = "5m" | "15m" | "1h" | "tomorrow-9";

export const SEND_LATER_PRESETS: ReadonlyArray<{
  readonly id: SendLaterPresetId;
  readonly label: string;
}> = [
  { id: "5m", label: msg("In 5 minutes") },
  { id: "15m", label: msg("In 15 minutes") },
  { id: "1h", label: msg("In 1 hour") },
  { id: "tomorrow-9", label: msg("Tomorrow at 9:00") },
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
  // Round in absolute time so the repeated hour at the end of DST stays in the future.
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000 + PRESET_OFFSET_MS[id]);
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
  return draftPrompt === scheduledPrompt;
}

const TITLE_PROMPT_CHARS = 40;

/** Task titles are editable, so the strip identifies composer sends by their stable ID. */
export const SEND_LATER_ID_PREFIX = "send-later-";

export function sendLaterTitle(prompt: string): string {
  const text = Array.from(prompt.replace(/\s+/g, " ").trim());
  const head =
    text.length > TITLE_PROMPT_CHARS
      ? `${text.slice(0, TITLE_PROMPT_CHARS).join("").trimEnd()}…`
      : text.join("");
  return m(msg`Send later: ${{ head }}`);
}

const lastScheduledTimes = new Map<string, string>();

export function rememberSendLaterTime(targetKey: string, runAt: string) {
  const now = Date.now();
  for (const [key, time] of lastScheduledTimes) {
    if (Date.parse(time) <= now) lastScheduledTimes.delete(key);
  }
  lastScheduledTimes.set(targetKey, runAt);
}

export function initialSendLaterTime(targetKey: string, now: Date): Date {
  const saved = lastScheduledTimes.get(targetKey);
  return saved && Date.parse(saved) > Date.now() ? new Date(saved) : sendLaterPresetTime("1h", now);
}
