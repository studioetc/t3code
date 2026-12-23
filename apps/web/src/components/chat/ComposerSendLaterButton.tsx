import { msg, T, useGT, useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { ClockIcon } from "lucide-react";
import { memo, useId, useRef, useState } from "react";
import {
  ScheduledTaskId,
  type ThreadId,
  type EnvironmentId,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn, randomUUID } from "../../lib/utils";
import { useEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

import { toDateTimeLocalValue } from "../settings/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Separator } from "../ui/separator";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useComposerMenuProps } from "./composerEventScope";
import { scheduledSendTimeLabel, sendClockTime } from "./composerScheduledSends.logic";
import {
  SEND_LATER_ID_PREFIX,
  SEND_LATER_PRESETS,
  initialSendLaterTime,
  parseSendLaterLocalInput,
  rememberSendLaterTime,
  sendLaterPresetTime,
  sendLaterTitle,
} from "./sendLater.logic";

const keepFocus = (event: React.PointerEvent) => event.preventDefault();

/** A draft has a reserved ID, but only a server thread can be continued. */
export const ComposerSendLaterButton = memo(function ComposerSendLaterButton(props: {
  readonly environmentId: EnvironmentId;
  readonly targetKey: string;
  readonly destination:
    | (Pick<
        ScheduledTaskUpsertInput,
        "projectId" | "modelSelection" | "runtimeMode" | "interactionMode" | "workspaceStrategy"
      > & { threadId: ThreadId | null })
    | null;
  readonly projectName?: string | undefined;
  /** Why the composer content cannot be sent later, such as attachments. */
  readonly contentDisabledReason: string | null;
  /** Reads the draft now; `clearIfUnchanged` empties that same draft later if it still holds `prompt`. */
  readonly readDraft: () => { readonly prompt: string; readonly clearIfUnchanged: () => void };
}) {
  const gt = useGT();
  const { environmentId, destination } = props;
  const newThread = destination?.threadId === null;
  const environment = useEnvironment(environmentId);
  const canSchedule = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "composer send later",
  });
  const menuProps = useComposerMenuProps();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // A retry of the same draft reuses its task id, so an attempt that reached the server
  // before failing on the way back cannot leave a second task.
  const attemptRef = useRef<{ readonly key: string; readonly id: ScheduledTaskId } | null>(null);

  const submissionPending = useRef(false);

  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const supportsOnce =
    environment?.serverConfig?.environment.capabilities.oneTimeSchedules === true;
  const disabledReason =
    destination === null
      ? (props.contentDisabledReason ?? gt`Wait for the project or thread to load`)
      : !connected
        ? gt`Environment disconnected`
        : !canSchedule
          ? gt`You don't have permission to schedule tasks here`
          : !supportsOnce
            ? gt`This environment can't schedule one-time sends`
            : props.contentDisabledReason;
  const disabled = disabledReason !== null || busy;

  const schedule = async (runAt: Date, now: Date) => {
    if (submissionPending.current || destination === null || disabledReason !== null) return;
    const draft = props.readDraft();
    const prompt = draft.prompt.trim();
    if (!prompt) return;
    if (runAt.getTime() <= Date.now()) {
      toastManager.add(
        stackedThreadToast({ type: "warning", title: gt`Pick a time in the future` }),
      );
      return;
    }
    const runAtIso = runAt.toISOString();
    const attemptKey = JSON.stringify([
      environmentId,
      destination.projectId,
      destination.threadId,
      prompt,
    ]);
    const id =
      attemptRef.current?.key === attemptKey
        ? attemptRef.current.id
        : ScheduledTaskId.make(`${SEND_LATER_ID_PREFIX}${randomUUID()}`);
    attemptRef.current = { key: attemptKey, id };
    const input: ScheduledTaskUpsertInput = {
      id,
      title: sendLaterTitle(prompt),
      prompt,
      enabled: true,
      schedule: { type: "once", runAt: runAtIso },
      ...destination,
      threadMode: newThread ? "new_thread" : "continue",
      creationSource: "web",
    };
    submissionPending.current = true;
    setBusy(true);
    const result = await upsertTask({ environmentId, input });
    submissionPending.current = false;
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not schedule message`,
            description: error instanceof Error ? error.message : String(error),
          }),
        );
      }
      return;
    }
    rememberSendLaterTime(
      props.targetKey,
      result.value.task.schedule.type === "once" ? result.value.task.schedule.runAt : runAtIso,
    );
    attemptRef.current = null;
    setOpen(false);
    draft.clearIfUnchanged();
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: newThread ? gt`New thread scheduled` : gt`Message scheduled`,
        description: scheduledSendTimeLabel(runAtIso, now.getTime()),
      }),
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
          <PopoverTrigger
            disabled={busy}
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Send later`}
                onPointerDown={keepFocus}
              />
            }
          >
            <ClockIcon />
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipPopup>{disabledReason ?? gt`Send later`}</TooltipPopup>
      </Tooltip>
      <PopoverPopup side="top" align="end" padding="compact" {...menuProps}>
        {open ? (
          <SendLaterMenu
            targetKey={props.targetKey}
            heading={
              newThread
                ? props.projectName
                  ? gt`New thread in ${{ project: props.projectName }}`
                  : gt`Schedule a new thread`
                : gt`Send later`
            }
            blockedReason={disabledReason}
            busy={disabled}
            onSchedule={(runAt, now) => void schedule(runAt, now)}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
});

const CUSTOM_TIME_PROBLEMS = {
  incomplete: msg("Pick a date and time"),
  skipped: msg("That time is skipped by a daylight saving change"),
  past: msg("Pick a time in the future"),
} as const;

/** Mounted while the popover is open, so its times follow the clock and reset on each open. */
function SendLaterMenu(props: {
  readonly heading: string;
  readonly targetKey: string;
  readonly blockedReason: string | null;
  readonly busy: boolean;
  readonly onSchedule: (runAt: Date, now: Date) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  // Labels and clicks share this instant, so a preset sends at the time it shows.
  const now = new Date(`${nowMinute}:00.000Z`);
  const [customValue, setCustomValue] = useState(() =>
    toDateTimeLocalValue(initialSendLaterTime(props.targetKey, now)),
  );
  const hintId = useId();
  const custom = parseSendLaterLocalInput(customValue, now);
  const customRunAt = "runAt" in custom ? custom.runAt : null;

  return (
    <div className="flex w-72 flex-col gap-0.5">
      <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{props.heading}</p>
      {props.blockedReason ? (
        <p role="status" className="px-2 pb-2 text-sm text-foreground">
          {props.blockedReason}
        </p>
      ) : null}
      {SEND_LATER_PRESETS.map((preset) => {
        const runAt = sendLaterPresetTime(preset.id, now);
        return (
          <Button
            key={preset.id}
            type="button"
            size="sm"
            variant="ghost"
            className="w-full justify-between"
            disabled={props.busy}
            onClick={() => props.onSchedule(runAt, now)}
          >
            <span>{messages(preset.label)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {sendClockTime(runAt)}
            </span>
          </Button>
        );
      })}
      <Separator className="my-1" />
      <div className="flex items-center gap-1.5 px-1">
        <Input
          type="datetime-local"
          disabled={props.busy}
          nativeInput
          size="sm"
          aria-label={gt`Custom send time`}
          aria-describedby={hintId}
          className="min-w-0 flex-1"
          min={toDateTimeLocalValue(now)}
          value={customValue}
          onChange={(event) => setCustomValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            // The popup is portaled, but React events still bubble to the composer form.
            event.stopPropagation();
            event.preventDefault();
            if (!props.busy && !event.repeat && customRunAt !== null)
              props.onSchedule(customRunAt, now);
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={props.busy || customRunAt === null}
          onClick={() => {
            if (customRunAt !== null) props.onSchedule(customRunAt, now);
          }}
        >
          <T>Schedule</T>
        </Button>
      </div>
      <p
        id={hintId}
        className={cn(
          "px-2 pt-1 text-xs",
          "problem" in custom && custom.problem !== "incomplete"
            ? "text-destructive"
            : "text-muted-foreground",
        )}
      >
        {props.blockedReason
          ? null
          : "problem" in custom
            ? messages(CUSTOM_TIME_PROBLEMS[custom.problem])
            : gt`Sends ${{ time: scheduledSendTimeLabel(custom.runAt.toISOString(), now.getTime()) }}`}
      </p>
    </div>
  );
}
