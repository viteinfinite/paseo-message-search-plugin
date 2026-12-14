import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { View } from "react-native";
import type { SearchResult } from "../shared/contracts";
import { openResult } from "./open-result";
import { RADIUS, SPACING } from "./paseo-tokens";
import { INITIAL_SEARCH_STATE, SearchPanel } from "./search-panel";

/** Full-page fallback, used when the floating launcher is not mounted. */
export function SearchScreen({ theme, layout, host, navigation }: PluginScreenProps) {
  const [state, setState] = useState(INITIAL_SEARCH_STATE);
  const open = (result: SearchResult) => {
    if (navigation && (!result.serverId || result.serverId === host.id)) {
      navigation.openAgent({ agentId: result.agentId });
    } else {
      openResult(result, host.id);
    }
  };
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        paddingTop: layout.compact ? 0 : SPACING[12],
        backgroundColor: theme.colors.surface0,
      }}
    >
      <View
        style={
          layout.compact
            ? { flex: 1, alignSelf: "stretch" }
            : {
                // The Command Center panel's frame (command-center.tsx, styles.panel).
                width: 640,
                maxWidth: "92%",
                height: 560,
                maxHeight: "80%",
                borderWidth: 1,
                borderColor: theme.colors.border,
                borderRadius: RADIUS.lg,
                overflow: "hidden",
              }
        }
      >
        <SearchPanel
          theme={theme}
          layout={layout}
          host={host}
          state={state}
          onStateChange={setState}
          onOpen={open}
        />
      </View>
    </View>
  );
}
