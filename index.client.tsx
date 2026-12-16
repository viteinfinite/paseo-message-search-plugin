import type { PluginClientContext } from "@getpaseo/plugin/client";
import { rebuildRpc } from "./shared/contracts";
import { registerPeer } from "./client/peers";
import { SearchLauncher } from "./client/search-launcher";
import { SearchScreen } from "./client/search-screen";

export default function contribute(client: PluginClientContext) {
  const removers = [
    registerPeer(client),
    client.addScreen({ id: "search", title: "Search messages", Component: SearchScreen }),
    client.addSidebarHeaderItem({
      id: "search",
      title: "Search messages",
      Component: SearchLauncher,
    }),
    client.addAction({
      id: "open",
      title: "Search messages",
      icon: "MessageSquareText",
      context: "global",
      // Runs only when no mounted launcher took the action first.
      run: ({ openScreen }) => openScreen({ screenId: "search" }),
    }),
    client.addAction({
      id: "rebuild",
      title: "Rebuild message search index",
      icon: "RefreshCw",
      context: "global",
      run: async ({ rpc }) => {
        await rpc(rebuildRpc, {});
      },
    }),
    client.addKeybinding({ action: "open", combo: "Mod+Shift+K" }),
    client.addCommandCenterItem({ id: "open", action: "open" }),
    client.addCommandCenterItem({ id: "rebuild", action: "rebuild" }),
  ];
  return () => {
    for (const remove of removers.reverse()) remove();
  };
}
