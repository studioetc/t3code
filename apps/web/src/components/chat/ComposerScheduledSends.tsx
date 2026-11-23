import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ScheduledTaskId, type ThreadId } from "@t3tools/contracts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { ChevronDownIcon, Clock3Icon, PencilIcon } from "lucide-react";
import { memo, useEffect, useId, useRef, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import { useQuietThreadProjection } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ScheduledRelativeLabel } from "../settings/ScheduledTasksSettings";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerBanner } from "./ComposerBanner";
import {
  scheduledSendTimeLabel,
  threadScheduledSends,
  type VisibleScheduledSend,
} from "./composerScheduledSends.logic";
import { SEND_LATER_TITLE_PREFIX } from "./sendLater.logic";

const VISIBLE_WITHOUT_EXPANDING = 2;

function ScheduledSendTime(props: { readonly runAt: string }) {
  const nowMinute = useNowMinute();
  return scheduledSendTimeLabel(props.runAt, Date.parse(`${nowMinute}:00.000Z`));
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
  readonly threadId: ThreadId;
  /** False while the composer cannot take text, such as while a question is answering. */
  readonly canEdit: boolean;
  /** Adds the text to the open draft now; `undo` takes it back out if the draft is unchanged. */
  readonly onEdit: (text: string) => { readonly undo: () => boolean };
}) {
  const { environmentId } = props;
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const supportsOnce =
    environment?.serverConfig?.environment.capabilities.oneTimeSchedules === true;
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId),
  );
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
  const listId = useId();
  const removingSpentRef = useRef(new Set<ScheduledTaskId>());

  const tasks = tasksQuery.data?.tasks ?? [];
  // Only a failed run needs the thread's messages, to tell a failed turn from a failed send.
  const projection = useQuietThreadProjection(
    tasks.some((task) => task.threadId === props.threadId && task.lastRunStatus === "failed")
      ? scopeThreadRef(environmentId, props.threadId)
      : null,
  )?.projection;
  const sends = threadScheduledSends(
    tasks,
    props.threadId,
    (id) => projection?.messages.some((message) => message.scheduledTaskId === id) === true,
  );
  const spentIds = sends.spent.map((send) => send.id).join("\n");
  const canCleanUp = connected && canOperate;

  const removeSpent = useStableCallback((ids: ReadonlyArray<ScheduledTaskId>) => {
    const removing = removingSpentRef.current;
    for (const id of ids) {
      if (removing.has(id)) continue;
      removing.add(id);
      void deleteTask({ environmentId, input: { id } }).finally(() => removing.delete(id));
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deletes delivered one-off tasks on the server, which keeps them after they run
  useEffect(() => {
    if (canCleanUp && spentIds !== "")
      removeSpent(spentIds.split("\n").map((id) => ScheduledTaskId.make(id)));
  }, [canCleanUp, removeSpent, spentIds]);

  const next = sends.visible[0];
  if (next === undefined) return null;

  const withBusy = async (
    send: VisibleScheduledSend,
    action: SendAction,
    run: () => Promise<void>,
  ) => {
    if (busy !== null) return;
    setBusy({ id: send.id, action });
    await run();
    setBusy(null);
  };

  // Pausing first means a failed delete cannot leave the task to fire again at its time. A
  // spent task is removed by the cleanup above, so the delete reports nothing.
  const sendNow = (send: VisibleScheduledSend) =>
    withBusy(send, "send", async () => {
      const input = { id: send.id };
      const paused = await setTaskEnabled({ environmentId, input: { ...input, enabled: false } });
      if (!settled(paused, "Could not send now")) return;
      // It fired on schedule since this row was drawn; running it again would send it twice.
      if (paused.value.task.lastRunAt !== send.lastRunAt) return;
      const ran = await runTaskNow({ environmentId, input });
      if (ran._tag === "Success" && ran.value.task.lastRunStatus !== "failed") {
        await deleteTask({ environmentId, input });
        return;
      }
      if (ran._tag === "Failure" && isAtomCommandInterrupted(ran)) return;
      reportFailure(
        "Could not send now",
        ran._tag === "Success"
          ? (ran.value.task.lastRunError ?? "The message was not sent.")
          : squashAtomCommandFailure(ran),
      );
      // Keep the original schedule when it is still ahead.
      if (send.enabled && Date.parse(send.schedule.runAt) > Date.now()) {
        settled(
          await setTaskEnabled({ environmentId, input: { ...input, enabled: true } }),
          "Could not restore the scheduled time",
        );
      }
    });

  const cancel = (send: VisibleScheduledSend) =>
    withBusy(send, "cancel", async () => {
      settled(
        await deleteTask({ environmentId, input: { id: send.id } }),
        send.state === "waiting" ? "Could not cancel scheduled send" : "Could not dismiss",
      );
    });

  // The text lands in the composer before the delete, so a failed delete loses nothing.
  const edit = (send: VisibleScheduledSend) =>
    withBusy(send, "edit", async () => {
      if (!props.canEdit) return;
      const restored = props.onEdit(send.prompt);
      const removed = await deleteTask({ environmentId, input: { id: send.id } });
      if (removed._tag === "Success" || isAtomCommandInterrupted(removed)) return;
      reportFailure(
        "Could not move the scheduled send to the composer",
        restored.undo()
          ? squashAtomCommandFailure(removed)
          : "It is still scheduled, and the composer has a copy. Remove one to avoid sending it twice.",
      );
    });

  const collapsible = sends.visible.length > VISIBLE_WITHOUT_EXPANDING;
  const showRows = !collapsible || expanded;
  const actionsDisabled = busy !== null || !connected;

  return (
    <ComposerBanner.Attachment data-composer-scheduled-sends="true">
      <ComposerBanner.Root density="comfortable" data-chat-composer-collapsed-controls="true">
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
                {sends.visible.length} scheduled sends
              </span>
              <span className="truncate text-muted-foreground">
                · next <ScheduledSendTime runAt={next.schedule.runAt} />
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
          <ul id={listId} aria-label="Scheduled sends" className="m-0 list-none p-0">
            {sends.visible.map((send) => {
              const name = send.title.slice(SEND_LATER_TITLE_PREFIX.length);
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
                      </TooltipPopup>
                    </Tooltip>
                    {sending ? (
                      <span className="flex-none text-muted-foreground">Sending…</span>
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
                        {send.state === "failed" ? "Failed to send" : "Not sent"}
                      </span>
                    )}
                  </ComposerBanner.Content>
                  {canOperate ? (
                    <ComposerBanner.Actions>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon-xs"
                              variant="ghost-muted"
                              aria-label={`Edit scheduled send: ${name}`}
                              disabled={actionsDisabled || !props.canEdit}
                              onClick={() => void edit(send)}
                            />
                          }
                        >
                          <PencilIcon />
                        </TooltipTrigger>
                        <TooltipPopup>Move back to the composer</TooltipPopup>
                      </Tooltip>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`${send.state === "failed" ? "Retry" : "Send now"}: ${name}`}
                        disabled={actionsDisabled}
                        onClick={() => void sendNow(send)}
                      >
                        {send.state === "failed" ? "Retry" : "Send now"}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        aria-label={`${waiting ? "Cancel" : "Dismiss"} scheduled send: ${name}`}
                        disabled={actionsDisabled}
                        onClick={() => void cancel(send)}
                      >
                        {waiting ? "Cancel" : "Dismiss"}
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
});
