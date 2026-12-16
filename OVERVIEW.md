# Message search

Search the text of every user and agent message across all agents on a host, archived agents included, and jump to the chat that matched.

## How it works

The daemon side keeps a SQLite FTS5 index (trigram tokenizer, case- and accent-insensitive) at `$PASEO_HOME/plugin-data/paseo-message-search/index.sqlite`. On first use it reads the timeline of each agent through the Paseo SDK. After that it syncs an agent incrementally when one of its turns ends, and rescans the agent list every 10 minutes.

Results are ranked by match relevance (BM25), boosted for your own messages, and decayed by age with a 14-day half-life. Each agent shows at most three hits. When several hosts are searched, results are scored again from the combined statistics of their indexes, so they rank as if they shared one.

## Use

- Press Mod+Shift+K, pick "Search messages" in the Command Center, or click the "Search messages" row in the sidebar. The search opens in a dialog styled like the Command Center.
- Type words to match all of them. Use "double quotes" for an exact phrase.
- Pills under the field filter by author (All, You, Agent), cycle the sort (Best match, Newest, Oldest) and the date range, pick projects, and include or hide archived chats.
- Arrow keys move the selection and Enter opens the chat. Clicking a row does the same.
- "Rebuild message search index" in the Command Center wipes the index and reads everything again.
- With several hosts in the app, the dropdown at the right of the search field picks which host to search. "Any", the default, searches all of them and merges the results. Each host keeps its own index, and only hosts with this plugin installed are listed. If a connected host cannot be searched, an info icon beside the dropdown shows the command that installs the plugin there.

## Limits

- Results appear in the plugin's own screen, not inside the Command Center list.
- Only user and assistant message text is indexed. Reasoning, tool calls and tool output are not.
- Search terms under three characters fall back to a slower scan.
- The index stays on the daemon machine. Nothing is sent elsewhere.
