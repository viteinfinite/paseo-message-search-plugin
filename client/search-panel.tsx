import type { PluginHostProps } from "@getpaseo/plugin/client";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { FlatList, Icon, ProjectIcon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, Text, type TextInput as NativeTextInput, View } from "react-native";
import {
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  type IndexStatus,
  projectsRpc,
  type SearchResult,
  searchRpc,
  type Sort,
  statusRpc,
} from "../shared/contracts";
import {
  HostDropdownMenu,
  HostDropdownTrigger,
  type HostOption,
  InstallHint,
  InstallHintTrigger,
} from "./host-dropdown";
import { mergeResults } from "./merge-results";
import {
  CONTROL_SM,
  derivePaseoColors,
  LINE,
  RADIUS,
  ROW_INSET,
  SECTION_GAP,
  SPACING,
} from "./paseo-tokens";
import { type HostRpc, resolvePeers } from "./peers";

const DEBOUNCE_MS = 120;
const RESULT_LIMIT = 50;

export type DateRange = "any" | "day" | "week" | "month" | "year";
const DATE_RANGES: { id: DateRange; label: string; days: number | null }[] = [
  { id: "any", label: "Any time", days: null },
  { id: "day", label: "Past day", days: 1 },
  { id: "week", label: "Past week", days: 7 },
  { id: "month", label: "Past month", days: 30 },
  { id: "year", label: "Past year", days: 365 },
];
const SORTS: { id: Sort; label: string }[] = [
  { id: "relevance", label: "Best match" },
  { id: "newest", label: "Newest" },
  { id: "oldest", label: "Oldest" },
];
type Role = "all" | "user" | "assistant";
const ROLES: { id: Role; label: string }[] = [
  { id: "all", label: "All" },
  { id: "user", label: "You" },
  { id: "assistant", label: "Agent" },
];

export interface SearchState {
  /** Host whose index is searched; null searches every host. */
  hostId: string | null;
  query: string;
  sort: Sort;
  projects: string[];
  role: Role;
  range: DateRange;
  includeArchived: boolean;
}

export const INITIAL_SEARCH_STATE: SearchState = {
  hostId: null,
  query: "",
  sort: "relevance",
  projects: [],
  role: "all",
  range: "any",
  includeArchived: true,
};

const next = <T,>(list: { id: T }[], current: T): T =>
  list[(list.findIndex((item) => item.id === current) + 1) % list.length]!.id;

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

/** Paseo's sidebar-style relative time: "now", "5m", "3h", "2d", then a date. */
function shortTime(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 86_400 * 7) return `${Math.floor(seconds / 86_400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function dateSection(iso: string): string {
  const day = new Date(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = (today.getTime() - new Date(day).setHours(0, 0, 0, 0)) / 86_400_000;
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "This week";
  if (diff < 30) return "This month";
  return "Older";
}

function splitSnippet(snippet: string): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = [];
  let rest = snippet;
  while (rest.length > 0) {
    const start = rest.indexOf(HIGHLIGHT_START);
    if (start < 0) {
      parts.push({ text: rest, hit: false });
      break;
    }
    if (start > 0) parts.push({ text: rest.slice(0, start), hit: false });
    const end = rest.indexOf(HIGHLIGHT_END, start + 1);
    const stop = end < 0 ? rest.length : end;
    parts.push({ text: rest.slice(start + 1, stop), hit: true });
    rest = end < 0 ? "" : rest.slice(end + 1);
  }
  return parts;
}

function sinceFor(range: DateRange): string | undefined {
  const days = DATE_RANGES.find((r) => r.id === range)?.days;
  return days == null ? undefined : new Date(Date.now() - days * 86_400_000).toISOString();
}

/** Sums progress over the searched hosts. */
function indexingLabel(statuses: IndexStatus[]): string | null {
  if (statuses.some((s) => s.state === "indexing")) {
    const sum = (key: "indexedAgents" | "totalAgents") =>
      statuses.reduce((total, s) => total + s[key], 0);
    return `Indexing ${sum("indexedAgents")}/${sum("totalAgents")}`;
  }
  return statuses.some((s) => s.state === "error") ? "Index error" : null;
}

interface PillStyles {
  pill: object;
  pillSelected: object;
  pillHover: object;
  pillLabel: object;
  pillLabelSelected: object;
}

/** One of Paseo's small pill segments: muted label, surface3 fill when selected. */
function Pill({
  styles,
  label,
  selected,
  onPress,
  trailing,
  accessibilityLabel,
  style,
}: {
  styles: PillStyles;
  label?: string;
  selected: boolean;
  onPress(): void;
  trailing?: ReactNode;
  accessibilityLabel?: string;
  style?: object;
}) {
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => [
        styles.pill,
        style,
        selected || pressed ? styles.pillSelected : hover ? styles.pillHover : null,
      ]}
    >
      {label ? (
        <Text
          style={[styles.pillLabel, selected ? styles.pillLabelSelected : null]}
          numberOfLines={1}
        >
          {label}
        </Text>
      ) : null}
      {trailing}
    </Pressable>
  );
}

type ListEntry =
  | { kind: "section"; key: string; label: string; first: boolean }
  | { kind: "result"; key: string; result: SearchResult; index: number }
  | { kind: "project"; key: string; name: string; messages: number; index: number };

export interface SearchPanelProps extends Pick<PluginHostProps, "theme" | "layout" | "host"> {
  state: SearchState;
  onStateChange(next: SearchState): void;
  onOpen(result: SearchResult): void;
}

/**
 * Message search laid out like Paseo's Command Center: a borderless field over a divider, a
 * row of small pills, then sectioned rows with Paseo's row metrics and state colours.
 */
export function SearchPanel({
  theme,
  layout,
  host,
  state,
  onStateChange,
  onOpen,
}: SearchPanelProps) {
  const hosts = useHosts();
  const ownSearch = useRpc(searchRpc);
  const ownStatus = useRpc(statusRpc);
  const ownProjects = useRpc(projectsRpc);
  const peers = useQuery({
    queryKey: ["message-search-peers", hosts.map((h) => `${h.serverId}:${h.status}`).join()],
    queryFn: resolvePeers,
    enabled: hosts.length > 1,
    // Plugin copies can register after the first lookup, so look again on each opening.
    refetchOnMount: "always",
  });
  const labelOf = (id: string) =>
    hosts.find((h) => h.serverId === id)?.label ?? (id === host.id ? host.label : id);
  const searchable = [host.id, ...(peers.data?.keys() ?? [])].filter(
    (id, index, all) =>
      all.indexOf(id) === index && (id === host.id || hosts.some((h) => h.serverId === id)),
  );
  // A picked host that went away falls back to every host.
  const picked =
    state.hostId && (peers.isLoading || searchable.includes(state.hostId)) ? state.hostId : null;
  const targets = picked ? searchable.filter((id) => id === picked) : searchable;
  const hostOptions: HostOption[] = [
    { id: null, label: "Any" },
    ...hosts
      .filter((h) => searchable.includes(h.serverId))
      .map((h) => ({ id: h.serverId, label: h.label })),
  ];
  // Offline hosts are left out: whether they have the plugin is unknown.
  const missing = peers.isSuccess
    ? hosts.filter((h) => h.status === "online" && !searchable.includes(h.serverId))
    : [];
  /** The RPC of another host's plugin copy; undefined for the host this panel runs on. */
  const peerOf = (id: string): HostRpc | undefined =>
    id === host.id ? undefined : peers.data?.get(id);
  const [selected, setSelected] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const [sublist, setSublist] = useState<"projects" | null>(null);
  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const [installHintOpen, setInstallHintOpen] = useState(false);
  const [hostHighlight, setHostHighlight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const input = useRef<NativeTextInput>(null);
  const set = (patch: Partial<SearchState>) => onStateChange({ ...state, ...patch });
  const query = useDebounced(state.query.trim(), DEBOUNCE_MS);
  const compact = layout.compact;

  const filters = {
    sort: state.sort,
    projects: state.projects,
    role: state.role === "all" ? undefined : state.role,
    since: sinceFor(state.range),
    includeArchived: state.includeArchived,
  };
  // One query per host, so a slow or offline host does not hold back the others.
  const statuses = useQueries({
    queries: targets.map((id) => ({
      queryKey: ["message-search-status", id],
      queryFn: () => peerOf(id)?.(statusRpc, {}) ?? ownStatus({}),
      refetchInterval: (q: { state: { data?: IndexStatus } }) =>
        q.state.data?.state === "indexing" ? 1500 : 15000,
    })),
  });
  const searches = useQueries({
    queries: targets.map((id, i) => ({
      queryKey: ["message-search", id, query, { ...filters, since: state.range }],
      queryFn: () => {
        const request = { query, limit: RESULT_LIMIT, ...filters };
        return peerOf(id)?.(searchRpc, request) ?? ownSearch(request);
      },
      enabled: query.length > 0,
      refetchInterval: statuses[i]?.data?.state === "indexing" ? 2000 : (false as const),
    })),
  });
  const projectLists = useQueries({
    queries: targets.map((id) => ({
      queryKey: ["message-search-projects", id],
      queryFn: () => peerOf(id)?.(projectsRpc, {}) ?? ownProjects({}),
      staleTime: 30_000,
    })),
  });

  const answered = targets.flatMap((hostId, i) => {
    const data = searches[i]?.data;
    return data ? [{ hostId, results: data.results, stats: data.stats }] : [];
  });
  const searching = targets.length === 0 || searches.some((q) => q.isFetching);
  const failed = targets.filter((_id, i) => searches[i]?.isError);
  // Keep rows while typing, but never show one host's rows under another's name.
  const scope = picked ?? "any";
  const previous = useRef<{ scope: string; rows: SearchResult[] }>({ scope, rows: [] });
  let rows: SearchResult[] = [];
  if (query && answered.length > 0) rows = mergeResults(answered, state.sort, RESULT_LIMIT);
  else if (query && searching && previous.current.scope === scope) rows = previous.current.rows;
  useEffect(() => {
    previous.current = { scope, rows };
  });

  const entries: ListEntry[] = [];
  if (sublist === "projects") {
    // The same project can live on several hosts; the filter goes by name, so list it once.
    const counts = new Map<string, number>();
    for (const list of projectLists) {
      for (const p of list.data?.projects ?? []) {
        counts.set(p.name, (counts.get(p.name) ?? 0) + p.messages);
      }
    }
    entries.push({ kind: "project", key: "p:*", name: "", messages: 0, index: 0 });
    [...counts]
      .sort((a, b) => b[1] - a[1])
      .forEach(([name, messages], i) =>
        entries.push({ kind: "project", key: `p:${name}`, name, messages, index: i + 1 }),
      );
  } else {
    let label: string | null = null;
    rows.forEach((result, index) => {
      const section = state.sort === "relevance" ? "Messages" : dateSection(result.timestamp);
      if (section !== label) {
        entries.push({
          kind: "section",
          key: `s:${section}`,
          label: section,
          first: label === null,
        });
        label = section;
      }
      entries.push({
        kind: "result",
        key: `r:${result.serverId}:${result.agentId}:${result.timestamp}:${index}`,
        result,
        index,
      });
    });
  }

  const selectable = entries.filter((e) => e.kind !== "section") as Exclude<
    ListEntry,
    { kind: "section" }
  >[];
  useEffect(
    () => setSelected(0),
    [picked, query, state.sort, state.projects, state.role, state.range, sublist],
  );

  const activate = (entry: (typeof selectable)[number] | undefined) => {
    if (!entry) return;
    if (entry.kind === "result") onOpen(entry.result);
    else if (entry.name === "") set({ projects: [] });
    else
      set({
        projects: state.projects.includes(entry.name)
          ? state.projects.filter((p) => p !== entry.name)
          : [...state.projects, entry.name],
      });
  };

  const focusInput = () => {
    // On touch devices this would pop the keyboard up.
    if (Platform.OS === "web" && !compact) input.current?.focus();
  };
  const toggleHostMenu = () => {
    if (!hostMenuOpen) {
      void peers.refetch();
      setHostHighlight(
        Math.max(
          0,
          hostOptions.findIndex((o) => o.id === picked),
        ),
      );
    }
    setHostMenuOpen(!hostMenuOpen);
    focusInput();
  };
  const pickHost = (id: string | null) => {
    // Another host may not have the picked projects; every host together has them all.
    if (id !== picked) set({ hostId: id, projects: id === null ? state.projects : [] });
    setHostMenuOpen(false);
    focusInput();
  };

  const c = useMemo(() => derivePaseoColors(theme), [theme]);
  const fs = { sm: theme.fontSize?.sm ?? 12, base: theme.fontSize?.base ?? 14 };
  const rowInset = compact ? ROW_INSET.compact : ROW_INSET.desktop;
  const controlHeight = compact ? CONTROL_SM.touch : CONTROL_SM.pointer;
  const interaction = c.interactionHighlight;

  const s = useMemo(
    () => ({
      header: {
        paddingHorizontal: SPACING[4],
        paddingVertical: SPACING[3],
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: SPACING[2],
      },
      input: {
        flex: 1,
        minWidth: 0,
        fontSize: fs.base,
        paddingVertical: SPACING[1],
        paddingHorizontal: 0,
        color: theme.colors.foreground,
        borderWidth: 0,
        backgroundColor: "transparent",
        ...(Platform.OS === "web" ? { outlineWidth: 0 } : {}),
      },
      status: { color: theme.colors.foregroundMuted, fontSize: fs.sm, flexShrink: 0 },
      tabBar: { paddingTop: SECTION_GAP, paddingBottom: SPACING[3], minHeight: controlHeight },
      tabList: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: SPACING[1],
        paddingHorizontal: SPACING[4],
        minHeight: controlHeight,
      },
      pill: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: SPACING[1],
        minHeight: controlHeight - 4,
        paddingHorizontal: SPACING[2],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: "transparent",
      },
      pillSelected: { backgroundColor: c.surface3 },
      pillHover: { backgroundColor: interaction },
      pillLabel: { color: theme.colors.foregroundMuted, fontSize: fs.sm },
      pillLabelSelected: { color: theme.colors.foreground },
      pillDivider: {
        width: 1,
        height: 14,
        backgroundColor: theme.colors.border,
        marginHorizontal: SPACING[1],
      },
      sublistBar: {
        minHeight: controlHeight,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: SPACING[1],
        paddingHorizontal: SPACING[4],
      },
      sublistTitle: { color: theme.colors.foreground, fontSize: fs.base },
      sectionLabel: {
        paddingHorizontal: SPACING[4],
        paddingTop: SECTION_GAP,
        paddingBottom: SECTION_GAP,
        fontSize: fs.sm,
        lineHeight: LINE.sectionLabel,
        color: theme.colors.foregroundMuted,
      },
      sectionDivider: {
        height: 1,
        marginVertical: SECTION_GAP,
        backgroundColor: theme.colors.border,
      },
      row: {
        paddingHorizontal: SPACING[4],
        paddingVertical: rowInset,
        justifyContent: "center" as const,
      },
      rowHover: { backgroundColor: c.surfaceHover },
      rowActive: { backgroundColor: c.surfaceSelected },
      rowContent: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: SPACING[3],
      },
      rowMain: {
        flex: 1,
        minWidth: 0,
        flexDirection: "row" as const,
        gap: SPACING[3],
        alignItems: "flex-start" as const,
      },
      iconSlot: {
        width: 16,
        height: LINE.title,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      textContent: { flex: 1, minWidth: 0 },
      title: {
        color: theme.colors.foreground,
        fontSize: fs.base,
        lineHeight: LINE.title,
        flexShrink: 1,
        minWidth: 0,
      },
      titleSingleLine: {
        color: theme.colors.foreground,
        fontSize: fs.base,
        lineHeight: LINE.singleLine,
        flexShrink: 1,
        minWidth: 0,
      },
      subtitle: { color: theme.colors.foregroundMuted, fontSize: fs.sm, lineHeight: LINE.subtitle },
      mark: { backgroundColor: c.surface3, color: theme.colors.foreground },
      rowTrailing: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: SPACING[2],
        flexShrink: 0,
        maxWidth: "45%" as const,
      },
      rowValue: {
        color: theme.colors.foregroundMuted,
        fontSize: fs.sm,
        lineHeight: LINE.singleLine,
        flexShrink: 1,
        minWidth: 0,
      },
      emptyText: {
        paddingHorizontal: SPACING[4],
        paddingVertical: SPACING[6],
        textAlign: "center" as const,
        color: theme.colors.foregroundMuted,
        fontSize: fs.base,
      },
    }),
    [theme, c, fs.sm, fs.base, rowInset, controlHeight, interaction],
  );

  const projectLabel =
    state.projects.length === 0
      ? "All projects"
      : state.projects.length === 1
        ? state.projects[0]!
        : `${state.projects.length} projects`;
  const statusLabel =
    failed.length > 0 && rows.length > 0
      ? failed.length === 1
        ? "1 host failed"
        : `${failed.length} hosts failed`
      : indexingLabel(statuses.flatMap((q) => (q.data ? [q.data] : [])));

  const renderEntry = (entry: ListEntry) => {
    if (entry.kind === "section") {
      return (
        <View>
          {entry.first ? null : <View style={s.sectionDivider} />}
          <Text style={s.sectionLabel}>{entry.label}</Text>
        </View>
      );
    }
    const position = selectable.indexOf(entry);
    const rowStyle = [
      s.row,
      position === selected ? s.rowActive : position === hovered ? s.rowHover : null,
    ];
    if (entry.kind === "project") {
      const all = entry.name === "";
      const on = all ? state.projects.length === 0 : state.projects.includes(entry.name);
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: on }}
          onPress={() => activate(entry)}
          onHoverIn={() => setHovered(position)}
          onHoverOut={() => setHovered((h) => (h === position ? null : h))}
          style={rowStyle}
        >
          <View style={s.rowContent}>
            <View style={[s.rowMain, { alignItems: "center" }]}>
              <View style={[s.iconSlot, { height: LINE.singleLine }]}>
                <Icon
                  name={all ? "Layers" : "Folder"}
                  size={14}
                  color={theme.colors.foregroundMuted}
                />
              </View>
              <Text style={s.titleSingleLine} numberOfLines={1}>
                {all ? "All projects" : entry.name}
              </Text>
            </View>
            <View style={s.rowTrailing}>
              {all ? null : <Text style={s.rowValue}>{entry.messages.toLocaleString()}</Text>}
              {on ? <Icon name="Check" size={14} color={theme.colors.foreground} /> : null}
            </View>
          </View>
        </Pressable>
      );
    }
    const r = entry.result;
    const hostId = r.serverId ?? host.id;
    const project = r.projectKey
      ? {
          kind: "project" as const,
          key: JSON.stringify([hostId, r.projectKey]),
          hostId,
          id: r.projectKey,
        }
      : null;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${r.agentTitle ?? "agent"}`}
        onPress={() => activate(entry)}
        onHoverIn={() => setHovered(position)}
        onHoverOut={() => setHovered((h) => (h === position ? null : h))}
        style={rowStyle}
      >
        <View style={s.rowContent}>
          <View style={s.rowMain}>
            <View style={s.iconSlot}>
              {project ? (
                <ProjectIcon project={project} size={16} displayName={r.projectName ?? undefined} />
              ) : (
                <Icon name="MessageSquare" size={14} color={theme.colors.foregroundMuted} />
              )}
            </View>
            <View style={s.textContent}>
              <Text style={s.title} numberOfLines={1}>
                {r.agentTitle ?? "Untitled agent"}
              </Text>
              <Text style={s.subtitle} numberOfLines={1}>
                {r.role === "user" ? "You: " : ""}
                {splitSnippet(r.snippet).map((part, i) =>
                  part.hit ? (
                    <Text key={i} style={s.mark}>
                      {part.text}
                    </Text>
                  ) : (
                    part.text
                  ),
                )}
              </Text>
            </View>
          </View>
          <View style={s.rowTrailing}>
            <Text style={s.rowValue} numberOfLines={1}>
              {[
                r.projectName,
                targets.length > 1 && !compact ? labelOf(hostId) : null,
                r.archived ? "Archived" : null,
                shortTime(r.timestamp),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  };

  const emptyText = !query
    ? "Search messages across every chat"
    : searching
      ? "Searching…"
      : failed.length > 0
        ? `Search failed on ${failed.map(labelOf).join(", ")}: ${String(searches.find((q) => q.isError)?.error)}`
        : "No results";

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}>
      <View style={s.header} onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}>
        <TextInput
          ref={input}
          autoFocus
          value={state.query}
          onChangeText={(q) => {
            setHostMenuOpen(false);
            setInstallHintOpen(false);
            set({ query: q });
          }}
          placeholder="Search messages"
          placeholderTextColor={theme.colors.foregroundMuted}
          style={s.input}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          blurOnSubmit={false}
          onSubmitEditing={() => {
            if (hostMenuOpen) pickHost(hostOptions[hostHighlight]?.id ?? null);
            else activate(selectable[selected]);
          }}
          onKeyPress={(event) => {
            const key = event.nativeEvent.key;
            if (hostMenuOpen) {
              if (key === "ArrowDown")
                setHostHighlight((i) => Math.min(i + 1, hostOptions.length - 1));
              if (key === "ArrowUp") setHostHighlight((i) => Math.max(0, i - 1));
              return;
            }
            if (key === "ArrowDown")
              setSelected((i) => Math.min(i + 1, Math.max(0, selectable.length - 1)));
            if (key === "ArrowUp") setSelected((i) => Math.max(0, i - 1));
            if (key === "Backspace" && sublist && state.query === "") setSublist(null);
          }}
        />
        {statusLabel ? <Text style={s.status}>{statusLabel}</Text> : null}
        {missing.length > 0 ? (
          <InstallHintTrigger
            theme={theme}
            colors={c}
            open={installHintOpen}
            height={controlHeight}
            onPress={() => {
              setHostMenuOpen(false);
              setInstallHintOpen((open) => !open);
            }}
          />
        ) : null}
        {hosts.length > 1 ? (
          <HostDropdownTrigger
            theme={theme}
            colors={c}
            fontSize={fs.sm}
            label={picked ? labelOf(picked) : "Any"}
            open={hostMenuOpen}
            height={controlHeight}
            onPress={toggleHostMenu}
          />
        ) : null}
      </View>

      <View style={s.tabBar}>
        {sublist ? (
          <View style={s.sublistBar}>
            <Pill
              styles={s}
              accessibilityLabel="Back"
              selected={false}
              onPress={() => setSublist(null)}
              style={{ marginLeft: -(SPACING[3] + 1), paddingHorizontal: SPACING[1] }}
              trailing={<Icon name="ChevronLeft" size={16} color={theme.colors.foregroundMuted} />}
            />
            <Text style={s.sublistTitle}>Projects</Text>
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            style={{ flexGrow: 0, flexShrink: 0 }}
          >
            <View style={s.tabList}>
              {ROLES.map((r) => (
                <Pill
                  styles={s}
                  key={r.id}
                  label={r.label}
                  selected={state.role === r.id}
                  onPress={() => set({ role: r.id })}
                />
              ))}
              <View style={s.pillDivider} />
              <Pill
                styles={s}
                label={SORTS.find((x) => x.id === state.sort)!.label}
                selected={state.sort !== "relevance"}
                onPress={() => set({ sort: next(SORTS, state.sort) })}
                trailing={
                  <Icon name="ArrowUpDown" size={12} color={theme.colors.foregroundMuted} />
                }
              />
              <Pill
                styles={s}
                label={DATE_RANGES.find((x) => x.id === state.range)!.label}
                selected={state.range !== "any"}
                onPress={() => set({ range: next(DATE_RANGES, state.range) })}
                trailing={<Icon name="Calendar" size={12} color={theme.colors.foregroundMuted} />}
              />
              <Pill
                styles={s}
                label={projectLabel}
                selected={state.projects.length > 0}
                onPress={() => setSublist("projects")}
                trailing={
                  <Icon name="ChevronRight" size={12} color={theme.colors.foregroundMuted} />
                }
              />
              <Pill
                styles={s}
                label="Archived"
                selected={state.includeArchived}
                onPress={() => set({ includeArchived: !state.includeArchived })}
              />
            </View>
          </ScrollView>
        )}
      </View>

      <FlatList
        data={entries}
        style={{ flex: 1, minHeight: 0 }}
        keyboardShouldPersistTaps="always"
        keyExtractor={(entry) => entry.key}
        renderItem={({ item }) => renderEntry(item)}
        ListEmptyComponent={<Text style={s.emptyText}>{emptyText}</Text>}
      />

      {hostMenuOpen ? (
        <HostDropdownMenu
          theme={theme}
          colors={c}
          fontSize={fs.base}
          top={headerHeight - SPACING[1]}
          rowInset={rowInset}
          options={hostOptions}
          value={picked}
          highlighted={hostHighlight}
          onHighlight={setHostHighlight}
          onSelect={pickHost}
          onClose={() => setHostMenuOpen(false)}
        />
      ) : null}
      {installHintOpen && missing.length > 0 ? (
        <InstallHint
          theme={theme}
          colors={c}
          fontSize={fs.base}
          top={headerHeight - SPACING[1]}
          hosts={missing.map((h) => h.label)}
          onClose={() => setInstallHintOpen(false)}
        />
      ) : null}
    </View>
  );
}
