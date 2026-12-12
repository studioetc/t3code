import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import {
  DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER,
  SIDEBAR_ACTIVE_THREAD_ORDER_KEY,
  SidebarActiveThreadOrder,
} from "../sidebarActiveThreadOrder";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const ACTIVE_THREAD_ORDER_LABELS: Record<SidebarActiveThreadOrder, string> = {
  last_sent: msg("Last message you sent"),
  default: msg("T3 Code default"),
};
const isActiveThreadOrder = Schema.is(SidebarActiveThreadOrder);

export function ActiveThreadOrderSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const [order, setOrder] = useLocalStorage(
    SIDEBAR_ACTIVE_THREAD_ORDER_KEY,
    DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER,
    SidebarActiveThreadOrder,
  );
  return (
    <SettingsRow
      {...setting("active-thread-order")}
      devicePreference
      description={
        <T>
          Last message you sent lists Active newest first and turns off dragging within Active. T3
          Code default keeps your arranged order. The Boring sidebar always uses last message. Saved
          on this device.
        </T>
      }
      resetAction={
        order !== DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER ? (
          <SettingResetButton
            ariaLabel={gt`Reset active thread order to default`}
            onClick={() => setOrder(DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER)}
          />
        ) : null
      }
      control={
        <Select
          value={order}
          onValueChange={(value) => {
            if (isActiveThreadOrder(value)) setOrder(value);
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-44" aria-label={gt`Active thread order`}>
            <SelectValue>{m(ACTIVE_THREAD_ORDER_LABELS[order])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {SidebarActiveThreadOrder.literals.map((value) => (
              <SelectItem hideIndicator key={value} value={value}>
                {m(ACTIVE_THREAD_ORDER_LABELS[value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
