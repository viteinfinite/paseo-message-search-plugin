import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** Marks the start and end of a matched span inside a snippet. */
export const HIGHLIGHT_START = "\u0001";
export const HIGHLIGHT_END = "\u0002";

export const SortSchema = z.enum(["relevance", "newest", "oldest"]);
export type Sort = z.infer<typeof SortSchema>;

export const SearchFiltersSchema = z.object({
  sort: SortSchema.optional(),
  /** Project names to keep; empty or missing keeps every project. */
  projects: z.array(z.string()).optional(),
  role: z.enum(["user", "assistant"]).optional(),
  /** ISO timestamp; keeps messages at or after it. */
  since: z.string().optional(),
  includeArchived: z.boolean().optional(),
});
export type SearchFilters = z.infer<typeof SearchFiltersSchema>;

/** What BM25 needs to know about one message. Lengths are in trigrams, as FTS5 counts them. */
export const MatchStatsSchema = z.object({
  length: z.number(),
  /** Occurrences of each ranked search term, in query order. */
  termCounts: z.array(z.number()),
});
export type MatchStats = z.infer<typeof MatchStatsSchema>;

/** What BM25 needs to know about a whole index, so a client can rank several together. */
export const IndexStatsSchema = z.object({
  messages: z.number(),
  totalLength: z.number(),
  /** Messages containing each ranked search term, in query order. */
  termMessages: z.array(z.number()),
});
export type IndexStats = z.infer<typeof IndexStatsSchema>;

export const SearchResultSchema = z.object({
  /** Host that owns the agent, for paseo://h/<serverId>/agent/<agentId> links. */
  serverId: z.string().nullable(),
  agentId: z.string(),
  agentTitle: z.string().nullable(),
  projectName: z.string().nullable(),
  projectKey: z.string().nullable(),
  provider: z.string().nullable(),
  archived: z.boolean(),
  role: z.enum(["user", "assistant"]),
  snippet: z.string(),
  timestamp: z.string(),
  /** Optional here and below: hosts on older versions do not send it. */
  match: MatchStatsSchema.optional(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

export const IndexStatusSchema = z.object({
  state: z.enum(["idle", "indexing", "error"]),
  indexedAgents: z.number(),
  totalAgents: z.number(),
  messages: z.number(),
  error: z.string().nullable(),
});
export type IndexStatus = z.infer<typeof IndexStatusSchema>;

export const searchRpc = defineRpc({
  name: "messages.search",
  input: SearchFiltersSchema.extend({
    query: z.string(),
    limit: z.number().int().positive().max(200).optional(),
  }),
  output: z.object({
    results: z.array(SearchResultSchema),
    status: IndexStatusSchema,
    stats: IndexStatsSchema.optional(),
  }),
});

/** Names the host a copy of the plugin runs on. */
export const hostRpc = defineRpc({
  name: "messages.host",
  input: z.object({}),
  output: z.object({ serverId: z.string().nullable() }),
});

export const statusRpc = defineRpc({
  name: "messages.status",
  input: z.object({}),
  output: IndexStatusSchema,
});

export const rebuildRpc = defineRpc({
  name: "messages.rebuild",
  input: z.object({}),
  output: IndexStatusSchema,
});

export const ProjectFacetSchema = z.object({ name: z.string(), messages: z.number() });

export const projectsRpc = defineRpc({
  name: "messages.projects",
  input: z.object({}),
  output: z.object({ projects: z.array(ProjectFacetSchema) }),
});
