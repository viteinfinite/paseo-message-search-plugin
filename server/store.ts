import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  type IndexStats,
  type SearchFilters,
  type SearchResult,
} from "../shared/contracts";
import { RECENCY_HALF_LIFE_DAYS, USER_MESSAGE_BOOST } from "../shared/ranking";

const SCHEMA_VERSION = 2;
const PER_AGENT_LIMIT = 3;

export interface AgentRow {
  id: string;
  title: string | null;
  projectName: string | null;
  projectKey: string | null;
  provider: string | null;
  archived: boolean;
  updatedAt: string | null;
  epoch: string | null;
  lastSeq: number | null;
}

export interface MessageRow {
  seqStart: number;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
}

function defaultPath(): string {
  const home = process.env.PASEO_HOME ?? join(homedir(), ".paseo");
  const dir = join(home, "plugin-data", "paseo-message-search");
  mkdirSync(dir, { recursive: true });
  return join(dir, "index.sqlite");
}

/** Splits a query into terms. Quoted text stays one phrase. */
export function parseQuery(query: string): string[] {
  const terms: string[] = [];
  const re = /"([^"]+)"|(\S+)/g;
  for (const match of query.matchAll(re)) {
    const term = (match[1] ?? match[2] ?? "").trim();
    if (term) terms.push(term);
  }
  return terms;
}

// The trigram tokenizer needs 3+ characters for MATCH, so only these terms are ranked.
const isRanked = (term: string) => [...term].length >= 3;
const ftsPhrase = (term: string) => `"${term.replaceAll('"', '""')}"`;

export class MessageStore {
  private db: DatabaseSync;
  /** Reading every message's length is slow, so keep the total until messages change. */
  private size: { messages: number; totalLength: number } | null = null;

  constructor(path = defaultPath()) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    const version = (this.db.prepare("PRAGMA user_version").get() as { user_version: number })
      .user_version;
    if (version !== SCHEMA_VERSION) {
      this.db.exec(`
        DROP TABLE IF EXISTS agents;
        DROP TABLE IF EXISTS messages;
        DROP TABLE IF EXISTS messages_fts;
      `);
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        title TEXT,
        project_name TEXT,
        project_key TEXT,
        provider TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT,
        epoch TEXT,
        last_seq INTEGER
      );
      CREATE TABLE IF NOT EXISTS messages (
        rowid INTEGER PRIMARY KEY,
        agent_id TEXT NOT NULL,
        seq_start INTEGER NOT NULL,
        role TEXT NOT NULL,
        ts TEXT NOT NULL,
        body TEXT NOT NULL,
        UNIQUE (agent_id, seq_start)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        body,
        content = 'messages',
        content_rowid = 'rowid',
        tokenize = 'trigram remove_diacritics 1'
      );
      CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts (rowid, body) VALUES (new.rowid, new.body);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts (messages_fts, rowid, body) VALUES ('delete', old.rowid, old.body);
      END;
      PRAGMA user_version = ${SCHEMA_VERSION};
    `);
  }

  close(): void {
    this.db.close();
  }

  getAgent(id: string): AgentRow | null {
    const row = this.db
      .prepare(
        "SELECT id, title, project_name, project_key, provider, archived, updated_at, epoch, last_seq FROM agents WHERE id = ?",
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      title: (row.title as string | null) ?? null,
      projectName: (row.project_name as string | null) ?? null,
      projectKey: (row.project_key as string | null) ?? null,
      provider: (row.provider as string | null) ?? null,
      archived: row.archived === 1,
      updatedAt: (row.updated_at as string | null) ?? null,
      epoch: (row.epoch as string | null) ?? null,
      lastSeq: (row.last_seq as number | null) ?? null,
    };
  }

  /** Saves the agent's display fields without touching its sync position. */
  upsertAgentMeta(
    agent: Pick<AgentRow, "id" | "title" | "projectName" | "projectKey" | "provider" | "archived">,
  ): void {
    this.db
      .prepare(
        `INSERT INTO agents (id, title, project_name, project_key, provider, archived)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           title = excluded.title,
           project_name = COALESCE(excluded.project_name, agents.project_name),
           project_key = COALESCE(excluded.project_key, agents.project_key),
           provider = COALESCE(excluded.provider, agents.provider),
           archived = excluded.archived`,
      )
      .run(
        agent.id,
        agent.title,
        agent.projectName,
        agent.projectKey,
        agent.provider,
        agent.archived ? 1 : 0,
      );
  }

  setArchived(id: string, archived: boolean): void {
    this.db.prepare("UPDATE agents SET archived = ? WHERE id = ?").run(archived ? 1 : 0, id);
  }

  setSyncPosition(id: string, epoch: string, lastSeq: number, updatedAt: string | null): void {
    this.db
      .prepare("UPDATE agents SET epoch = ?, last_seq = ?, updated_at = ? WHERE id = ?")
      .run(epoch, lastSeq, updatedAt, id);
  }

  clearAgentMessages(id: string): void {
    this.size = null;
    this.db.prepare("DELETE FROM messages WHERE agent_id = ?").run(id);
  }

  /** Removes rows a conversation rewind retired. */
  retire(id: string, fromSeq: number, untilSeq: number): void {
    this.size = null;
    this.db
      .prepare("DELETE FROM messages WHERE agent_id = ? AND seq_start >= ? AND seq_start < ?")
      .run(id, fromSeq, untilSeq);
  }

  writeMessages(agentId: string, rows: MessageRow[]): void {
    if (rows.length === 0) return;
    this.size = null;
    const del = this.db.prepare("DELETE FROM messages WHERE agent_id = ? AND seq_start = ?");
    const ins = this.db.prepare(
      "INSERT INTO messages (agent_id, seq_start, role, ts, body) VALUES (?, ?, ?, ?, ?)",
    );
    this.db.exec("BEGIN");
    try {
      for (const row of rows) {
        del.run(agentId, row.seqStart);
        ins.run(agentId, row.seqStart, row.role, row.timestamp, row.text);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  agentIds(): string[] {
    return (this.db.prepare("SELECT id FROM agents").all() as { id: string }[]).map((r) => r.id);
  }

  /** Deletes the agents, and their messages, whose IDs are given. */
  deleteAgents(ids: string[]): void {
    if (ids.length === 0) return;
    this.size = null;
    const msgs = this.db.prepare("DELETE FROM messages WHERE agent_id = ?");
    const agent = this.db.prepare("DELETE FROM agents WHERE id = ?");
    this.db.exec("BEGIN");
    try {
      for (const id of ids) {
        msgs.run(id);
        agent.run(id);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  wipe(): void {
    this.size = null;
    this.db.exec("DELETE FROM messages; DELETE FROM agents;");
  }

  counts(): { agents: number; messages: number } {
    const agents = (
      this.db.prepare("SELECT COUNT(*) AS n FROM agents WHERE epoch IS NOT NULL").get() as {
        n: number;
      }
    ).n;
    const messages = (this.db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number })
      .n;
    return { agents, messages };
  }

  projects(): { name: string; messages: number }[] {
    return (
      this.db
        .prepare(
          `SELECT a.project_name AS name, COUNT(*) AS messages
           FROM messages m JOIN agents a ON a.id = m.agent_id
           WHERE a.project_name IS NOT NULL
           GROUP BY a.project_name ORDER BY messages DESC`,
        )
        .all() as { name: string; messages: number }[]
    ).map((r) => ({ name: r.name, messages: r.messages }));
  }

  /** Index-wide numbers BM25 uses for `query`, before any filter, as bm25() itself counts. */
  stats(query: string): IndexStats {
    this.size ??= this.db
      .prepare(
        "SELECT COUNT(*) AS messages, COALESCE(SUM(MAX(LENGTH(body) - 2, 0)), 0) AS totalLength FROM messages",
      )
      .get() as { messages: number; totalLength: number };
    const count = this.db.prepare(
      "SELECT COUNT(*) AS n FROM messages_fts WHERE messages_fts MATCH ?",
    );
    return {
      messages: this.size.messages,
      totalLength: this.size.totalLength,
      termMessages: parseQuery(query)
        .filter(isRanked)
        .map((term) => (count.get(ftsPhrase(term)) as { n: number }).n),
    };
  }

  search(
    query: string,
    limit: number,
    filters: SearchFilters = {},
    serverId: string | null = null,
  ): SearchResult[] {
    const terms = parseQuery(query);
    if (terms.length === 0) return [];

    // Terms too short for MATCH use LIKE, which the same index also serves.
    const ftsTerms = terms.filter(isRanked);
    const likeTerms = terms.filter((t) => !isRanked(t));
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (ftsTerms.length > 0) {
      where.push("messages_fts MATCH ?");
      params.push(ftsTerms.map(ftsPhrase).join(" AND "));
    }
    for (const term of likeTerms) {
      where.push("messages_fts.body LIKE ? ESCAPE '\\'");
      params.push(`%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    if (filters.projects && filters.projects.length > 0) {
      where.push(`a.project_name IN (${filters.projects.map(() => "?").join(", ")})`);
      params.push(...filters.projects);
    }
    if (filters.role) {
      where.push("m.role = ?");
      params.push(filters.role);
    }
    if (filters.since) {
      where.push("m.ts >= ?");
      params.push(filters.since);
    }
    if (filters.includeArchived === false) where.push("COALESCE(a.archived, 0) = 0");

    const order =
      filters.sort === "newest"
        ? "m.ts DESC"
        : filters.sort === "oldest"
          ? "m.ts ASC"
          : "score ASC, m.ts DESC";

    const rank = ftsTerms.length > 0 ? "bm25(messages_fts)" : "-1.0";
    const sql = `
      SELECT m.agent_id, m.role, m.ts,
             m.body, MAX(LENGTH(m.body) - 2, 0) AS length,
             a.title, a.project_name, a.project_key, a.provider, a.archived,
             ${rank}
               * (CASE m.role WHEN 'user' THEN ${USER_MESSAGE_BOOST} ELSE 1.0 END)
               / (1.0 + MAX(0.0, julianday('now') - julianday(m.ts)) / ${RECENCY_HALF_LIFE_DAYS}.0)
               AS score
      FROM messages_fts
      JOIN messages m ON m.rowid = messages_fts.rowid
      LEFT JOIN agents a ON a.id = m.agent_id
      WHERE ${where.join(" AND ")}
      ORDER BY ${order}
      LIMIT ?`;
    params.push(limit * 6);

    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    const perAgent = new Map<string, number>();
    const results: SearchResult[] = [];
    for (const row of rows) {
      const agentId = row.agent_id as string;
      const seen = perAgent.get(agentId) ?? 0;
      if (seen >= PER_AGENT_LIMIT) continue;
      perAgent.set(agentId, seen + 1);
      const snip = makeSnippet(row.body as string, terms);
      results.push({
        serverId,
        agentId,
        agentTitle: (row.title as string | null) ?? null,
        projectName: (row.project_name as string | null) ?? null,
        projectKey: (row.project_key as string | null) ?? null,
        provider: (row.provider as string | null) ?? null,
        archived: row.archived === 1,
        role: row.role === "user" ? "user" : "assistant",
        snippet: snip.replace(/\s+/g, " ").trim(),
        timestamp: row.ts as string,
        match: {
          length: row.length as number,
          termCounts: countTerms(row.body as string, ftsTerms),
        },
      });
      if (results.length >= limit) break;
    }
    return results;
  }
}

// Results show the snippet on one line, so keep the first hit near its start.
const SNIPPET_BEFORE = 28;
const SNIPPET_LENGTH = 260;

/** Lowercases and strips accents one character at a time, so offsets match the original. */
function fold(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const base = c.normalize("NFD")[0] ?? c;
    const lower = base.toLowerCase();
    out += lower.length === 1 ? lower : c;
  }
  return out;
}

/** Counts each term's occurrences, overlapping ones included, as FTS5 does. */
function countTerms(body: string, terms: string[]): number[] {
  const folded = fold(body);
  return terms.map((term) => {
    const needle = fold(term);
    let count = 0;
    for (let at = folded.indexOf(needle); at >= 0; at = folded.indexOf(needle, at + 1)) count++;
    return count;
  });
}

/** Cuts a window around the first hit and marks every term inside it. */
export function makeSnippet(body: string, terms: string[]): string {
  const folded = fold(body);
  const needles = terms.map(fold).filter(Boolean);
  const hits: [number, number][] = [];
  for (const needle of needles) {
    let from = 0;
    for (;;) {
      const at = folded.indexOf(needle, from);
      if (at < 0) break;
      hits.push([at, at + needle.length]);
      from = at + needle.length;
    }
  }
  hits.sort((a, b) => a[0] - b[0]);
  const first = hits[0]?.[0] ?? 0;
  const start = Math.max(0, first - SNIPPET_BEFORE);
  const end = Math.min(body.length, start + SNIPPET_LENGTH);

  let out = start > 0 ? "…" : "";
  let cursor = start;
  for (const [a, b] of hits) {
    if (a < cursor || b > end) continue;
    out += body.slice(cursor, a) + HIGHLIGHT_START + body.slice(a, b) + HIGHLIGHT_END;
    cursor = b;
  }
  out += body.slice(cursor, end) + (end < body.length ? "…" : "");
  return out;
}
