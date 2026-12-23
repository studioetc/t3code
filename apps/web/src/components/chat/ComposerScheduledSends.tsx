import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon, Clock3Icon, PencilIcon } from "lucide-react";
import { memo, useId, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { requestConfirmDialog } from "../../confirmDialog";
import { cn } from "../../lib/utils";
import { useQuietThreadProjection } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toDateTimeLocalValue } from "../settings/scheduledTasksSettings.logic";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { parseSendLaterLocalInput, rememberSendLaterTime } from "./sendLater.logic";
import { ComposerBanner } from "./ComposerBanner";
import {
  canSendAfterPause,
  scheduledSendTimeLabel,
  threadScheduledSends,
  type VisibleScheduledSend,
} from "./composerScheduledSends.logic";

const VISIBLE_WITHOUT_EXPANDING = 2;

function ScheduledSendTime(props: { readonly runAt: string }) {
  const nowMinute = useNowMinute();
  return scheduledSendTimeLabel(
    props.runAt,
    Date.parse(`${nowMinute}:00.000Z`),
    undefined,
    useMessages(),
  );
}

function reportFailure(title: string, error: unknown) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : String(error),
    }),
  );
}

/** Reports a failed command unless it was interrupted; returns whether it succeeded. */
function settled<A, E>(
  result: AtomCommandResult<A, E>,
  failureTitle: string,
): result is Extract<AtomCommandResult<A, E>, { readonly _tag: "Success" }> {
  if (result._tag === "Success") return true;
  if (!isAtomCommandInterrupted(result)) {
    reportFailure(failureTitle, squashAtomCommandFailure(result));
  }
  return false;
}

type SendAction = "send" | "cancel" | "edit";

/** Send-later messages for this thread, shown above the composer until they are delivered. */
export const ComposerScheduledSends = memo(function ComposerScheduledSends(props: {
  readonly environmentId: EnvironmentId;
  readonly targetKey: string;
  readonly threadId: ThreadId | null;
  readonly projectId: ProjectId;
  /** False while the composer cannot take text, such as while a question is answering. */
  readonly canEdit: boolean;
  /** Adds the text to the open draft now; `undo` takes it back out if the draft is unchanged. */
  readonly onEdit: (text: string) => { readonly undo: () => boolean };
}) {
  const gt = useGT();
  const { environmentId } = props;
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const supportsOnce =
    environment?.serverConfig?.environment.capabilities.oneTimeSchedules === true;
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId),
  );
  const canSaveEdit = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled send edit",
  });
  const tasksQuery = useEnvironmentQuery(
    supportsOnce ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled send pause",
  });
  const runTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled send run now",
  });
  const deleteTask = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled send cancel",
  });
  const [busy, setBusy] = useState<{ id: ScheduledTaskId; action: SendAction } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<VisibleScheduledSend | null>(null);
  const listId = useId();

  const tasks = tasksQuery.data?.tasks ?? [];
  // Only a failed run needs the thread's messages, to tell a failed turn from a failed send.
  const projection = useQuietThreadProjection(
    props.threadId !== null &&
      tasks.some((task) => task.threadId === props.threadId && task.lastRunStatus === "failed")
      ? scopeThreadRef(environmentId, props.threadId)
      : null,
  )?.projection;
  const sends = threadScheduledSends(
    tasks,
    props,
    (id) => projection?.messages.some((message) => message.scheduledTaskId === id) === true,
  );
  const next = sends[0];

  const withBusy = async (
    send: VisibleScheduledSend,
    action: SendAction,
    run: () => Promise<void>,
  ) => {
    if (busy !== null) return;
    setBusy({ id: send.id, action });
    try {
      await run();
    } finally {
      setBusy(null);
    }
  };

  const pauseUnchanged = async (send: VisibleScheduledSend) => {
    const paused = await setTaskEnabled({ environmentId, input: { id: send.id, enabled: false } });
    if (!settled(paused, gt`Could not pause scheduled send`)) return false;
    if (!canSendAfterPause(send, paused.value.task)) {
      reportFailure(
        gt`Scheduled send changed`,
        gt`Check the thread and the updated schedule before trying again.`,
      );
      return false;
    }
    return true;
  };

  // Manual runs do not consume a future schedule. Pause it first, and never re-arm
  // after an ambiguous response because the server may already have dispatched it.
  const sendNow = (send: VisibleScheduledSend) =>
    withBusy(send, "send", async () => {
      if (send.state !== "waiting") {
        const warning = gt`This message may already be in the thread. Send it again?`;
        const confirmed =
          (await requestConfirmDialog(warning, { initialFocus: "cancel" })) ??
          window.confirm(warning);
        if (!confirmed) return;
      }
      const input = { id: send.id };
      if (!(await pauseUnchanged(send))) return;
      const ran = await runTaskNow({ environmentId, input });
      if (!settled(ran, gt`Could not confirm delivery. Check the thread before retrying.`)) return;
      if (ran.value.task.lastRunStatus === "failed") {
        reportFailure(
          gt`Scheduled send failed`,
          ran.value.task.lastRunError ?? gt`Check the thread before retrying.`,
        );
      }
    });

  const cancel = (send: VisibleScheduledSend) =>
    withBusy(send, "cancel", async () => {
      settled(
        await deleteTask({ environmentId, input: { id: send.id } }),
        send.state === "waiting" ? gt`Could not cancel scheduled send` : gt`Could not dismiss`,
      );
    });

  const saveEdit = (send: VisibleScheduledSend, prompt: string, runAt: string) =>
    withBusy(send, "edit", async () => {
      const result = await upsertTask({
        environmentId,
        input: {
          id: send.id,
          requireExisting: true,
          expectedPendingUpdatedAt: send.updatedAt,
          title: send.title,
          prompt,
          enabled: true,
          schedule: { type: "once", runAt },
          threadId: send.threadId,
          threadMode: send.threadMode,
          projectId: send.projectId,
          workspaceStrategy: send.workspaceStrategy,
          modelSelection: send.modelSelection,
          runtimeMode: send.runtimeMode,
          interactionMode: send.interactionMode,
          creationSource: send.creationSource,
        },
      });
      if (!settled(result, gt`Could not save scheduled send`)) return;
      rememberSendLaterTime(props.targetKey, runAt);
      setEditing(null);
      toastManager.add(stackedThreadToast({ type: "success", title: gt`Scheduled send updated` }));
    });

  // The text lands in the composer before the delete, so a failed delete loses nothing.
  const edit = (send: VisibleScheduledSend) =>
    withBusy(send, "edit", async () => {
      if (!props.canEdit) return;
      if (send.state === "waiting") {
        setEditing(send);
        return;
      }
      if (!(await pauseUnchanged(send))) return;
      const restored = props.onEdit(send.prompt);
      const removed = await deleteTask({ environmentId, input: { id: send.id } });
      if (removed._tag === "Success") return;
      reportFailure(
        gt`Could not move the scheduled send to the composer`,
        !isAtomCommandInterrupted(removed) && restored.undo()
          ? squashAtomCommandFailure(removed)
          : gt`The composer has a copy. Check whether the message is still scheduled before sending it.`,
      );
    });

  const collapsible = sends.length > VISIBLE_WITHOUT_EXPANDING;
  const showRows = !collapsible || expanded;
  const actionsDisabled = busy !== null || !connected;

  const editor =
    editing === null ? null : (
      <ScheduledSendEditor
        key={editing.id}
        send={editing}
        busy={busy !== null}
        canSave={connected && canSaveEdit}
        onClose={() => setEditing(null)}
        onSave={(prompt, runAt) => void saveEdit(editing, prompt, runAt)}
      />
    );
  const banner = next && (
    <ComposerBanner.Attachment data-composer-scheduled-sends="true">
      <ComposerBanner.Root density="comfortable" data-chat-composer-collapsed-controls="true">
        {canOperate && (!connected || !props.canEdit) ? (
          <p className="px-2 text-xs text-muted-foreground">
            {!connected
              ? gt`Reconnect to manage scheduled sends.`
              : gt`Editing is unavailable while the composer is busy.`}
          </p>
        ) : null}
        {collapsible ? (
          <ComposerBanner.Row
            render={<button type="button" />}
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            // Keep the composer focused; keyboard activation still works.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setExpanded((value) => !value)}
          >
            <ComposerBanner.Icon>
              <Clock3Icon />
            </ComposerBanner.Icon>
            <ComposerBanner.Content>
              <span className="truncate font-medium leading-7 sm:leading-6">
                <T>
                  <Var>{sends.length}</Var> scheduled sends
                </T>
              </span>
              <span className="truncate text-muted-foreground">
                {next.state === "waiting" ? (
                  <T>
                    · next{" "}
                    <Var>
                      <ScheduledSendTime runAt={next.schedule.runAt} />
                    </Var>
                  </T>
                ) : (
                  gt`· needs attention`
                )}
              </span>
            </ComposerBanner.Content>
            <ComposerBanner.Actions>
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "me-1.5 size-3.5 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
                  expanded && "rotate-180",
                )}
              />
            </ComposerBanner.Actions>
          </ComposerBanner.Row>
        ) : null}
        {showRows ? (
          <ul id={listId} aria-label={gt`Scheduled sends`} className="m-0 list-none p-0">
            {sends.map((send) => {
              const name = send.prompt.slice(0, 80);
              const delivered = send.state === "delivered-failure";
              const waiting = send.state === "waiting";
              const sending = busy?.id === send.id && busy.action === "send";
              return (
                <ComposerBanner.Row key={send.id} render={<li />} layout="wrap-actions">
                  <ComposerBanner.Icon className="h-(--composer-banner-icon-column) self-start">
                    <Clock3Icon />
                  </ComposerBanner.Icon>
                  <ComposerBanner.Content className="whitespace-nowrap">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <span
                            tabIndex={0}
                            className="min-w-0 truncate rounded-sm leading-7 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:leading-6"
                          />
                        }
                      >
                        {send.prompt}
                      </TooltipTrigger>
                      <TooltipPopup className="max-w-[min(30rem,calc(100vw-2rem))] whitespace-pre-wrap">
                        {send.prompt}
                        {!waiting && send.lastRunError ? (
                          <span className="mt-2 block">{send.lastRunError}</span>
                        ) : null}
                      </TooltipPopup>
                    </Tooltip>
                    {sending ? (
                      <span className="flex-none text-muted-foreground">
                        <T>Sending…</T>
                      </span>
                    ) : waiting ? (
                      <span className="flex-none text-muted-foreground">
                        <ScheduledSendTime runAt={send.schedule.runAt} />
                        <span className="@max-[400px]:sr-only">
                          {" · "}
                          <ScheduledRelativeLabel value={send.nextRunAt} />
                        </span>
                      </span>
                    ) : (
                      <span className="flex-none text-destructive">
                        {delivered
                          ? gt`Turn failed`
                          : send.state === "failed"
                            ? gt`Send failed`
                            : gt`Paused`}
                      </span>
                    )}
                  </ComposerBanner.Content>
                  {canOperate ? (
                    <ComposerBanner.Actions>
                      {!delivered ? (
                        <>
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  size="icon-xs"
                                  variant="ghost-muted"
                                  aria-label={gt`Edit scheduled send: ${{ name }}`}
                                  disabled={
                                    actionsDisabled || !props.canEdit || (waiting && !canSaveEdit)
                                  }
                                  onClick={() => void edit(send)}
                                />
                              }
                            >
                              <PencilIcon />
                            </TooltipTrigger>
                            <TooltipPopup>
                              {waiting ? gt`Edit scheduled send` : gt`Move back to the composer`}
                            </TooltipPopup>
                          </Tooltip>
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label={
                              send.state === "failed"
                                ? gt`Retry: ${{ name }}`
                                : gt`Send now: ${{ name }}`
                            }
                            disabled={actionsDisabled}
                            onClick={() => void sendNow(send)}
                          >
                            {send.state === "failed" ? gt`Retry` : gt`Send now`}
                          </Button>
                        </>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        aria-label={
                          waiting
                            ? gt`Cancel scheduled send: ${{ name }}`
                            : gt`Dismiss scheduled send: ${{ name }}`
                        }
                        disabled={actionsDisabled}
                        onClick={() => void cancel(send)}
                      >
                        {waiting ? gt`Cancel` : gt`Dismiss`}
                      </Button>
                    </ComposerBanner.Actions>
                  ) : null}
                </ComposerBanner.Row>
              );
            })}
          </ul>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
  return (
    <>
      {editor}
      {banner}
    </>
  );
});

function ScheduledSendEditor(props: {
  readonly send: VisibleScheduledSend;
  readonly busy: boolean;
  readonly canSave: boolean;
  readonly onClose: () => void;
  readonly onSave: (prompt: string, runAt: string) => void;
}) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const [prompt, setPrompt] = useState(props.send.prompt);
  const originalRunAt = props.send.schedule.runAt;
  const originalLocal = toDateTimeLocalValue(new Date(originalRunAt));
  const [localTime, setLocalTime] = useState(originalLocal);
  const now = new Date(`${nowMinute}:00.000Z`);
  const parsed = parseSendLaterLocalInput(localTime, now);
  // Reuse the stored instant when the picker has not changed, including at a DST overlap.
  const runAt =
    localTime === originalLocal
      ? originalRunAt
      : "runAt" in parsed
        ? parsed.runAt.toISOString()
        : null;
  const id = useId();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Edit scheduled send`}</DialogTitle>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3">
          <Textarea
            rows={4}
            aria-label={gt`Message`}
            value={prompt}
            disabled={props.busy}
            onChange={(event) => setPrompt(event.target.value)}
          />
          <label className="flex flex-col gap-1 text-sm" htmlFor={id}>
            {gt`Custom send time`}
            <Input
              id={id}
              type="datetime-local"
              nativeInput
              min={toDateTimeLocalValue(now)}
              disabled={props.busy}
              value={localTime}
              onChange={(event) => setLocalTime(event.target.value)}
            />
          </label>
          {runAt === null ? (
            <p
              role="status"
              className="text-sm text-destructive"
            >{gt`Pick a time in the future`}</p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={props.busy} onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            disabled={props.busy || !props.canSave || !prompt.trim() || runAt === null}
            onClick={() => {
              if (runAt !== null && Date.parse(runAt) > Date.now()) {
                props.onSave(prompt.trim(), runAt);
              } else {
                reportFailure(gt`Could not save scheduled send`, gt`Pick a time in the future`);
              }
            }}
          >
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
