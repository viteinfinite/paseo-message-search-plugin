import type { MatchStats, IndexStats } from "./contracts";

export const RECENCY_HALF_LIFE_DAYS = 14;
export const USER_MESSAGE_BOOST = 1.35;

// SQLite FTS5's own bm25() constants, so merged scores agree with a single host's order.
const K1 = 1.2;
const B = 0.75;
const MIN_IDF = 1e-6;
const DAY_MS = 86_400_000;

/** Adds up index statistics, as if the hosts shared one index. */
export function combineStats(all: IndexStats[]): IndexStats {
  return {
    messages: all.reduce((n, s) => n + s.messages, 0),
    totalLength: all.reduce((n, s) => n + s.totalLength, 0),
    termMessages: (all[0]?.termMessages ?? []).map((_, i) =>
      all.reduce((n, s) => n + (s.termMessages[i] ?? 0), 0),
    ),
  };
}

/** The store's relevance score, computed from `stats` instead of one index. Higher is better. */
export function relevanceScore(
  message: { role: "user" | "assistant"; timestamp: string; match: MatchStats },
  stats: IndexStats,
  now: number,
): number {
  const { length, termCounts } = message.match;
  const average = stats.totalLength / Math.max(1, stats.messages) || 1;
  // Queries with only short terms have no BM25 part; the store scores those by age and role.
  let score = termCounts.length === 0 ? 1 : 0;
  termCounts.forEach((count, i) => {
    const n = stats.termMessages[i] ?? 0;
    const idf = Math.max(MIN_IDF, Math.log((stats.messages - n + 0.5) / (n + 0.5)));
    score += (idf * count * (K1 + 1)) / (count + K1 * (1 - B + (B * length) / average));
  });
  const ageDays = Math.max(0, now - Date.parse(message.timestamp)) / DAY_MS;
  const boost = message.role === "user" ? USER_MESSAGE_BOOST : 1;
  return (score * boost) / (1 + ageDays / RECENCY_HALF_LIFE_DAYS);
}
