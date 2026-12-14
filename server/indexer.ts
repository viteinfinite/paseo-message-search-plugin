import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { IndexStatus } from "../shared/contracts";
import type { MessageRow, MessageStore } from "./store";

/** The Paseo SDK handed to handlers and hooks. */
type PaseoApi = PluginHandlerContext["paseo"];

const PAGE_LIMIT = 200;
const RESCAN_INTERVAL_MS = 10 * 60 * 1000;
const PAUSE_BETWEEN_AGENTS_MS = 25;

type AgentListEntry = Awaited<ReturnType<PaseoApi["agents"]["list"]>>["entries"][number];
type TimelinePage = Awaited<
  ReturnType<ReturnType<PaseoApi["agents"]["ref"]>["timeline"]["refetch"]>
>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Keeps the store in step with agent timelines. Paseo hands out its SDK only inside
 * handlers and hooks, so the indexer keeps the latest one it was given.
 */
export class Indexer {
  private paseo: PaseoApi | null = null;
  private state: IndexStatus["state"] = "idle";
  private error: string | null = null;
  private totalAgents = 0;
  private scanning: Promise<void> | null = null;
  private lastScanAt = 0;
  private pending = new Set<string>();
  private draining: Promise<void> | null = null;
  private stopped = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly store: MessageStore) {}

  /** Records the SDK and starts the first scan once one is available. */
  attach(paseo: PaseoApi): void {
    this.paseo = paseo;
    if (!this.timer && !this.stopped) {
      this.timer = setInterval(() => void this.scan(), RESCAN_INTERVAL_MS);
    }
    if (this.lastScanAt === 0) void this.scan();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  status(): IndexStatus {
    const counts = this.store.counts();
    return {
      state: this.state,
      indexedAgents: counts.agents,
      totalAgents: Math.max(this.totalAgents, counts.agents),
      messages: counts.messages,
      error: this.error,
    };
  }

  /** Queues one agent for an incremental sync, such as after a turn. */
  enqueue(agentId: string): void {
    this.pending.add(agentId);
    if (!this.draining) this.draining = this.drain().finally(() => (this.draining = null));
  }

  async rebuild(): Promise<void> {
    await this.scanning;
    this.store.wipe();
    this.lastScanAt = 0;
    await this.scan();
  }

  scan(): Promise<void> {
    if (this.scanning) return this.scanning;
    this.scanning = this.runScan().finally(() => (this.scanning = null));
    return this.scanning;
  }

  private async runScan(): Promise<void> {
    const paseo = this.paseo;
    if (!paseo || this.stopped) return;
    this.state = "indexing";
    this.error = null;
    try {
      // Only agents indexed before the list was read can be pruned. One created while
      // it loads may already be indexed by its turn hook but missing from the list.
      const indexedBefore = this.store.agentIds();
      const entries = await this.listAllAgents(paseo);
      if (this.stopped) return;
      this.totalAgents = entries.length;
      this.pruneMissing(indexedBefore, entries);
      const started = Date.now();
      let synced = 0;
      for (const entry of entries) {
        if (this.stopped) return;
        const { agent } = entry;
        this.store.upsertAgentMeta({
          id: agent.id,
          title: agent.title ?? null,
          projectName: entry.project?.projectName ?? null,
          projectKey: entry.project?.projectKey ?? null,
          provider: agent.provider ?? null,
          archived: agent.archivedAt != null,
        });
        const known = this.store.getAgent(agent.id);
        const unchanged = known?.epoch != null && known.updatedAt === agent.updatedAt;
        // A running turn is still streaming; its turn.after hook syncs it when it ends.
        if (unchanged || agent.status === "running") continue;
        try {
          await this.syncAgent(paseo, agent.id, agent.updatedAt ?? null);
          synced++;
        } catch (error) {
          console.error(`[message-search] sync failed for ${agent.id}`, error);
        }
        await sleep(PAUSE_BETWEEN_AGENTS_MS);
      }
      const counts = this.store.counts();
      console.log(
        `[message-search] scan done: ${entries.length} agents listed, ${synced} synced, ` +
          `${counts.messages} messages indexed in ${Date.now() - started} ms`,
      );
      this.state = "idle";
      this.lastScanAt = Date.now();
    } catch (error) {
      this.state = "error";
      this.error = error instanceof Error ? error.message : String(error);
      this.lastScanAt = Date.now();
      console.error("[message-search] scan failed", error);
    }
  }

  /**
   * Drops agents the daemon no longer has, such as hard-deleted chats. Runs only on a
   * complete list: a failed page throws before this, and an empty list is not trusted.
   */
  private pruneMissing(indexedBefore: string[], entries: AgentListEntry[]): void {
    if (entries.length === 0) return;
    const listed = new Set(entries.map((entry) => entry.agent.id));
    const missing = indexedBefore.filter((id) => !listed.has(id));
    if (missing.length === 0) return;
    this.pending.forEach((id) => missing.includes(id) && this.pending.delete(id));
    this.store.deleteAgents(missing);
    console.log(`[message-search] pruned ${missing.length} agents missing from the daemon`);
  }

  private async listAllAgents(paseo: PaseoApi): Promise<AgentListEntry[]> {
    const all: AgentListEntry[] = [];
    let cursor: string | undefined;
    do {
      const page = await paseo.agents.list({
        filter: { includeArchived: true },
        sort: [{ key: "updated_at", direction: "desc" }],
        page: { limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
      });
      all.push(...page.entries);
      cursor = page.pageInfo.hasMore ? (page.pageInfo.nextCursor ?? undefined) : undefined;
    } while (cursor && !this.stopped);
    return all;
  }

  private async drain(): Promise<void> {
    while (this.pending.size > 0 && !this.stopped) {
      const paseo = this.paseo;
      if (!paseo) return;
      const [agentId] = this.pending;
      this.pending.delete(agentId!);
      try {
        await this.syncAgent(paseo, agentId!, null);
      } catch (error) {
        console.error(`[message-search] sync failed for ${agentId}`, error);
      }
    }
  }

  /**
   * Reads what is new since the stored cursor. A new epoch or a stale cursor means the
   * history was replaced, so the agent is read again from the start.
   */
  private async syncAgent(
    paseo: PaseoApi,
    agentId: string,
    updatedAt: string | null,
  ): Promise<void> {
    const handle = paseo.agents.ref(agentId);
    const known = this.store.getAgent(agentId);

    let page: TimelinePage;
    if (known?.epoch != null && known.lastSeq != null) {
      page = await handle.timeline.refetch({
        direction: "after",
        cursor: { epoch: known.epoch, seq: known.lastSeq },
        limit: PAGE_LIMIT,
        projection: "projected",
      });
      if (page.reset || page.staleCursor || page.epoch !== known.epoch) {
        return this.fullSync(handle, agentId, updatedAt);
      }
    } else {
      return this.fullSync(handle, agentId, updatedAt);
    }

    this.updateMeta(agentId, page);
    let lastSeq = known.lastSeq;
    for (;;) {
      this.applyPage(agentId, page);
      lastSeq = page.endCursor?.seq ?? lastSeq;
      if (!page.hasNewer || !page.endCursor) break;
      page = await handle.timeline.refetch({
        direction: "after",
        cursor: page.endCursor,
        limit: PAGE_LIMIT,
        projection: "projected",
      });
    }
    this.store.setSyncPosition(agentId, page.epoch, lastSeq, updatedAt ?? known.updatedAt);
  }

  private async fullSync(
    handle: ReturnType<PaseoApi["agents"]["ref"]>,
    agentId: string,
    updatedAt: string | null,
  ): Promise<void> {
    // limit 0 returns every row of the current epoch.
    const page = await handle.timeline.refetch({
      direction: "tail",
      limit: 0,
      projection: "projected",
    });
    if (page.error) throw new Error(page.error);
    this.updateMeta(agentId, page);
    this.store.clearAgentMessages(agentId);
    this.applyPage(agentId, page);
    const lastSeq = page.endCursor?.seq ?? page.window.maxSeq;
    this.store.setSyncPosition(agentId, page.epoch, lastSeq, updatedAt);
  }

  private updateMeta(agentId: string, page: TimelinePage): void {
    const agent = page.agent;
    if (!agent) return;
    this.store.upsertAgentMeta({
      id: agentId,
      title: agent.title ?? null,
      projectName: null,
      projectKey: null,
      provider: agent.provider ?? null,
      archived: agent.archivedAt != null,
    });
  }

  private applyPage(agentId: string, page: TimelinePage): void {
    for (const retirement of page.retirements ?? []) {
      this.store.retire(agentId, retirement.retireFromSeq, retirement.seq);
    }
    const rows: MessageRow[] = [];
    for (const entry of page.entries) {
      const item = entry.item;
      if (item.type !== "user_message" && item.type !== "assistant_message") continue;
      const text = item.text.trim();
      if (!text) continue;
      rows.push({
        seqStart: entry.seqStart,
        role: item.type === "user_message" ? "user" : "assistant",
        text,
        timestamp: entry.timestamp,
      });
    }
    this.store.writeMessages(agentId, rows);
  }
}
