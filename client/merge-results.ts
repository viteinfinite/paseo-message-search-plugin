import type { SearchResult, Sort } from "../shared/contracts";

/** One host's results, in the order that host ranked them. */
export interface HostResults {
  hostId: string;
  results: SearchResult[];
}

/**
 * Combines results from several hosts. Best match interleaves by each host's own ranking:
 * BM25 scores depend on the index they came from, so they do not compare across hosts.
 */
export function mergeResults(lists: HostResults[], sort: Sort, limit: number): SearchResult[] {
  const rows = lists.flatMap(({ hostId, results }) =>
    results.map((result, rank) => ({
      result: { ...result, serverId: result.serverId ?? hostId },
      rank,
      time: Date.parse(result.timestamp),
    })),
  );
  rows.sort((a, b) => {
    if (sort === "oldest") return a.time - b.time;
    if (sort === "newest") return b.time - a.time;
    return a.rank - b.rank || b.time - a.time;
  });
  return rows.slice(0, limit).map((row) => row.result);
}
