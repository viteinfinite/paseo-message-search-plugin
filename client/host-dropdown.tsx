import { copyText, Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { type ReactNode, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { LINE, type PaseoColors, RADIUS, SPACING } from "./paseo-tokens";

export interface HostOption {
  /** null is "Any": every host. */
  id: string | null;
  label: string;
}

interface Look {
  theme: PluginTheme;
  colors: PaseoColors;
  fontSize: number;
}

/** The control at the right of the search field that shows the searched host. */
export function HostDropdownTrigger({
  theme,
  colors,
  fontSize,
  label,
  open,
  height,
  onPress,
}: Look & { label: string; open: boolean; height: number; onPress(): void }) {
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Host: ${label}`}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACING[1],
        flexShrink: 0,
        maxWidth: "40%",
        minHeight: height,
        paddingHorizontal: SPACING[2],
        borderRadius: RADIUS.md,
        backgroundColor: open
          ? colors.surface3
          : hover
            ? colors.interactionHighlight
            : "transparent",
      }}
    >
      <Icon name="Server" size={14} color={theme.colors.foregroundMuted} />
      <Text
        numberOfLines={1}
        style={{
          color: open ? theme.colors.foreground : theme.colors.foregroundMuted,
          fontSize,
          flexShrink: 1,
          minWidth: 0,
        }}
      >
        {label}
      </Text>
      <Icon name="ChevronDown" size={12} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

/**
 * A card floated over the panel under the field. Render it last in the panel so it paints
 * above the rows. Pressing anywhere else closes it.
 */
function FloatingCard({
  theme,
  top,
  style,
  closeLabel,
  onClose,
  children,
}: {
  theme: PluginTheme;
  top: number;
  style: object;
  closeLabel: string;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 10 }}>
      <Pressable
        accessibilityLabel={closeLabel}
        onPress={onClose}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        style={[
          {
            position: "absolute",
            top,
            right: SPACING[4],
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: RADIUS.lg,
            backgroundColor: theme.colors.surface1,
            shadowColor: "#000",
            shadowOpacity: 0.25,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
            elevation: 8,
          },
          style,
        ]}
      >
        {children}
      </View>
    </View>
  );
}

/** The open host list. */
export function HostDropdownMenu({
  theme,
  colors,
  fontSize,
  top,
  rowInset,
  options,
  value,
  highlighted,
  onHighlight,
  onSelect,
  onClose,
}: Look & {
  top: number;
  rowInset: number;
  options: HostOption[];
  value: string | null;
  highlighted: number;
  onHighlight(index: number): void;
  onSelect(id: string | null): void;
  onClose(): void;
}) {
  return (
    <FloatingCard
      theme={theme}
      top={top}
      style={{ minWidth: 180, maxWidth: "80%", maxHeight: 280, paddingVertical: SPACING[1] }}
      closeLabel="Close host list"
      onClose={onClose}
    >
      <ScrollView keyboardShouldPersistTaps="always" style={{ flexGrow: 0 }}>
        {options.map((option, index) => {
          const on = option.id === value;
          return (
            <Pressable
              key={option.id ?? "any"}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onSelect(option.id)}
              onHoverIn={() => onHighlight(index)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: SPACING[3],
                paddingHorizontal: SPACING[3],
                paddingVertical: rowInset,
                backgroundColor: index === highlighted ? colors.surfaceSelected : "transparent",
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.foreground,
                  fontSize,
                  lineHeight: LINE.singleLine,
                  flexShrink: 1,
                  minWidth: 0,
                }}
              >
                {option.label}
              </Text>
              <View style={{ width: 14 }}>
                {on ? <Icon name="Check" size={14} color={theme.colors.foreground} /> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </FloatingCard>
  );
}

const INSTALL_COMMAND = "paseo plugin install git:viteinfinite/paseo-message-search-plugin";

/** Shown beside the dropdown when some connected hosts cannot be searched. */
export function InstallHintTrigger({
  theme,
  colors,
  open,
  height,
  onPress,
}: Omit<Look, "fontSize"> & { open: boolean; height: number; onPress(): void }) {
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Some hosts cannot be searched. Show how to add them"
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={{
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        width: height,
        height,
        borderRadius: RADIUS.md,
        backgroundColor: open
          ? colors.surface3
          : hover
            ? colors.interactionHighlight
            : "transparent",
      }}
    >
      <Icon name="Info" size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

/** Suggests installing the plugin on `hosts`. Paseo gives plugins no API to install it for them. */
export function InstallHint({
  theme,
  colors,
  fontSize,
  top,
  hosts,
  onClose,
}: Look & { top: number; hosts: string[]; onClose(): void }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [hover, setHover] = useState(false);
  const one = hosts.length === 1;
  return (
    <FloatingCard
      theme={theme}
      top={top}
      style={{ width: 340, maxWidth: "90%", padding: SPACING[3], gap: SPACING[2] }}
      closeLabel="Close install suggestion"
      onClose={onClose}
    >
      <Text style={{ color: theme.colors.foreground, fontSize }}>
        {one ? `${hosts[0]} can't be searched yet` : `${hosts.length} hosts can't be searched yet`}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize - 2, lineHeight: 18 }}>
        {one
          ? "To include it, install Message search there by running this in a terminal on that host. Its Git needs access to the plugin's GitHub repository."
          : `To include ${hosts.join(", ")}, install Message search there by running this in a terminal on each one. Their Git needs access to the plugin's GitHub repository.`}
      </Text>
      <View
        style={{
          padding: SPACING[2],
          borderRadius: RADIUS.md,
          backgroundColor: theme.colors.surface0,
        }}
      >
        <Text
          selectable
          style={{
            color: theme.colors.foreground,
            fontSize: fontSize - 2,
            lineHeight: 18,
            fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
          }}
        >
          {INSTALL_COMMAND}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          void copyText(INSTALL_COMMAND).then(
            () => setCopy("copied"),
            () => setCopy("failed"),
          )
        }
        onHoverIn={() => setHover(true)}
        onHoverOut={() => setHover(false)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: SPACING[1],
          paddingHorizontal: SPACING[2],
          paddingVertical: SPACING[1],
          borderRadius: RADIUS.md,
          backgroundColor: hover ? colors.interactionHighlight : colors.surface3,
        }}
      >
        <Icon
          name={copy === "copied" ? "Check" : "Copy"}
          size={12}
          color={theme.colors.foreground}
        />
        <Text style={{ color: theme.colors.foreground, fontSize: fontSize - 2 }}>
          {copy === "copied"
            ? "Copied"
            : copy === "failed"
              ? "Copy failed, select the text instead"
              : "Copy command"}
        </Text>
      </Pressable>
    </FloatingCard>
  );
}
