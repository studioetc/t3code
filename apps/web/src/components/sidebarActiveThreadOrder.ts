import * as Schema from "effect/Schema";

// Fork-only: Active thread order. Kept in its own module so upstream rebases rarely conflict.
// Device-local in localStorage: the installed desktop app drops client settings keys it does not know.
export const SIDEBAR_ACTIVE_THREAD_ORDER_KEY = "t3code:sidebar:active-thread-order";
export const SidebarActiveThreadOrder = Schema.Literals(["last_sent", "default"]);
export type SidebarActiveThreadOrder = typeof SidebarActiveThreadOrder.Type;
export const DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER: SidebarActiveThreadOrder = "last_sent";

/** Boring-sidebar folders always list by last sent message; otherwise the setting decides. */
export function resolveActiveOrderedBySend(input: {
  readonly boringFolders: boolean;
  readonly order: SidebarActiveThreadOrder;
}): boolean {
  return input.boringFolders || input.order === "last_sent";
}
