import { openExternalUrl } from "@getpaseo/plugin/client";
import type { SearchResult } from "../shared/contracts";

/**
 * Opens the chat a result came from. Uses a paseo:// link, which Paseo routes in-app on
 * every platform, so surfaces without `navigation` (sidebar items, modals) can use it too.
 */
export function openResult(result: SearchResult, fallbackServerId: string): void {
  const serverId = result.serverId ?? fallbackServerId;
  void openExternalUrl(
    `paseo://h/${encodeURIComponent(serverId)}/agent/${encodeURIComponent(result.agentId)}`,
  );
}
