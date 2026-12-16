import type { IndexStats, SearchResult, Sort } from "../shared/contracts";
import { combineStats, relevanceScore } from "../shared/ranking";

/** One host's results, in the order that host ranked them. */
export interface HostResults {
  hostId: string;
  results: SearchResult[];
  /** Missing from hosts running a version that does not send it. */
  stats?: IndexStats;
}

/**
 * Combines results from several hosts. A host's own scores depend on its index, so best match
 * scores every result again from the hosts' combined statistics. If any host did not send
 * them, it interleaves by each host's own ranking instead.
 */
export function mergeResults(lists: HostResults[], sort: Sort, limit: number): SearchResult[] {
  const stats = lists.flatMap((list) => (list.stats ? [list.stats] : []));
  const combined =
    sort === "relevance" &&
    lists.length > 1 &&
    stats.length === lists.length &&
    lists.every((list) => list.results.every((result) => result.match))
      ? combineStats(stats)
      : null;
  const now = Date.now();
  const rows = lists.flatMap(({ hostId, results }) =>
    results.map((result, rank) => ({
      result: { ...result, serverId: result.serverId ?? hostId },
      rank,
      time: Date.parse(result.timestamp),
      score:
        combined && result.match
          ? relevanceScore({ ...result, match: result.match }, combined, now)
          : 0,
    })),
  );
  rows.sort((a, b) => {
    if (sort === "oldest") return a.time - b.time;
    if (sort === "newest") return b.time - a.time;
    if (combined) return b.score - a.score || b.time - a.time;
    return a.rank - b.rank || b.time - a.time;
  });
  return rows.slice(0, limit).map((row) => row.result);
}
