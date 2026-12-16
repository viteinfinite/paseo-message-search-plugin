import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { Indexer } from "./server/indexer";
import { MessageStore } from "./server/store";
import { hostRpc, projectsRpc, rebuildRpc, searchRpc, statusRpc } from "./shared/contracts";

/** The Paseo SDK handed to handlers and hooks. */
type PaseoApi = PluginHandlerContext["paseo"];

const DEFAULT_LIMIT = 50;

export default function contribute(server: PluginServerContext) {
  const store = new MessageStore();
  const indexer = new Indexer(store);

  // The daemon's own server ID, so the client can build paseo:// links to results.
  let serverId: string | null = null;
  const resolveServerId = async (paseo: PaseoApi): Promise<string | null> => {
    if (serverId) return serverId;
    try {
      serverId = (await paseo.hosts.list()).self.serverId;
    } catch (error) {
      console.error("[message-search] could not read this host's server ID", error);
    }
    return serverId;
  };

  server.handle(searchRpc, async ({ query, limit, ...filters }, { paseo }) => {
    indexer.attach(paseo);
    const id = await resolveServerId(paseo);
    const results = query.trim() ? store.search(query, limit ?? DEFAULT_LIMIT, filters, id) : [];
    return { results, status: indexer.status(), stats: store.stats(query) };
  });

  server.handle(hostRpc, async (_input, { paseo }) => ({
    serverId: await resolveServerId(paseo),
  }));

  server.handle(projectsRpc, async (_input, { paseo }) => {
    indexer.attach(paseo);
    return { projects: store.projects() };
  });

  server.handle(statusRpc, async (_input, { paseo }) => {
    indexer.attach(paseo);
    return indexer.status();
  });

  server.handle(rebuildRpc, async (_input, { paseo }) => {
    indexer.attach(paseo);
    void indexer.rebuild();
    return indexer.status();
  });

  server.addHook("agent.turn.after", async ({ agent }, { paseo }) => {
    indexer.attach(paseo);
    if (agent.background) return;
    indexer.enqueue(agent.id);
  });

  server.addHook("agent.archive.after", async ({ agent }, { paseo }) => {
    indexer.attach(paseo);
    store.setArchived(agent.id, true);
  });

  return () => {
    indexer.stop();
    store.close();
  };
}
