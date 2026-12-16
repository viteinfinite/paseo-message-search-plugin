import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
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
 * The open list, floated over the panel under the field. Render it last in the panel so it
 * paints above the rows. Pressing anywhere else closes it.
 */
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
    <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 10 }}>
      <Pressable
        accessibilityLabel="Close host list"
        onPress={onClose}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        style={{
          position: "absolute",
          top,
          right: SPACING[4],
          minWidth: 180,
          maxWidth: "80%",
          maxHeight: 280,
          paddingVertical: SPACING[1],
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: RADIUS.lg,
          backgroundColor: theme.colors.surface1,
          shadowColor: "#000",
          shadowOpacity: 0.25,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 8,
        }}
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
      </View>
    </View>
  );
}
