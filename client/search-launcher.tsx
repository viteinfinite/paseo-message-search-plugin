import { type PluginSidebarItemProps, useActionHandler } from "@getpaseo/plugin/client";
import { Modal, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useCallback, useState } from "react";
import type { SearchResult } from "../shared/contracts";
import { openResult } from "./open-result";
import { INITIAL_SEARCH_STATE, SearchPanel } from "./search-panel";

/**
 * A sidebar row that floats the search over the current view. While it is mounted it takes
 * the "open" action, so the shortcut and the Command Center row open the dialog. When the
 * sidebar is not mounted, the action's `run` opens the full screen instead.
 */
export function SearchLauncher({ theme, layout, host, openScreen }: PluginSidebarItemProps) {
  const [open, setOpen] = useState(false);
  // Kept here, not in the panel, so filters and the last query survive closing the dialog.
  const [state, setState] = useState(INITIAL_SEARCH_STATE);

  useActionHandler("open", () => setOpen(true));

  const onOpen = useCallback(
    (result: SearchResult) => {
      setOpen(false);
      openResult(result, host.id);
    },
    [host.id],
  );

  return (
    <>
      <SidebarRow icon="MessageSquareText" active={open} onPress={() => setOpen(true)} />
      <Modal title="Search messages" open={open} onOpenChange={setOpen}>
        <Modal.Content
          scrollable={false}
          contentContainerStyle={{ padding: 0, gap: 0 }}
          style={{ backgroundColor: theme.colors.surface0 }}
        >
          <SearchPanel
            theme={theme}
            layout={layout}
            host={host}
            state={state}
            onStateChange={setState}
            onOpen={onOpen}
            onSwitchHost={() => {
              // The full screen carries Paseo's host picker; the query and filters stay here.
              setOpen(false);
              openScreen({ screenId: "search" });
            }}
          />
        </Modal.Content>
      </Modal>
    </>
  );
}
