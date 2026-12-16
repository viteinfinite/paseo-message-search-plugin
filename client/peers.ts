import type { PluginClientContext } from "@getpaseo/plugin/client";
import { hostRpc } from "../shared/contracts";

export type HostRpc = PluginClientContext["rpc"];

const PEERS = Symbol.for("paseo-message-search.peers");
const RESOLVE_TIMEOUT_MS = 4000;

/**
 * Paseo evaluates one copy of this plugin per connected host, all in the same app, and binds
 * each copy's `client.rpc` to its own host. The copies share those functions here, so a dialog
 * opened by one copy can search the index of another host.
 */
function peers(): Set<HostRpc> {
  const existing = Reflect.get(globalThis, PEERS) as Set<HostRpc> | undefined;
  if (existing) return existing;
  const created = new Set<HostRpc>();
  Reflect.set(globalThis, PEERS, created);
  return created;
}

export function registerPeer(client: PluginClientContext): () => void {
  const rpc: HostRpc = (contract, input) => client.rpc(contract, input);
  peers().add(rpc);
  return () => void peers().delete(rpc);
}

/** Asks each copy which host it serves. Hosts that fail or do not answer in time are left out. */
export async function resolvePeers(): Promise<Map<string, HostRpc>> {
  const found = new Map<string, HostRpc>();
  await Promise.all(
    [...peers()].map(async (rpc) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("timed out")), RESOLVE_TIMEOUT_MS);
        });
        const { serverId } = await Promise.race([rpc(hostRpc, {}), timeout]);
        if (serverId) found.set(serverId, rpc);
      } catch {
        // Offline, or running a version without this RPC.
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return found;
}
