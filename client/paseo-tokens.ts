import type { PluginTheme } from "@getpaseo/plugin";

/**
 * Paseo's own design tokens and colour derivations, copied from the app (v0.21.1) so this
 * plugin's search looks like the Command Center. Sources:
 * - packages/app/src/styles/theme.ts (SPACING, BORDER_RADIUS, FONT_SIZE, shadow.lg)
 * - packages/app/src/styles/derive-colors.ts (surface hover/selected, surface3)
 * - packages/app/src/utils/color.ts (stepContrast)
 * - packages/app/src/command-center/list-metrics.ts (line heights, row insets)
 * - packages/app/src/components/ui/control-geometry.ts (sm control height)
 */
export const SPACING = { 0.5: 2, 1: 4, 1.5: 6, 2: 8, 3: 12, 4: 16, 6: 24, 12: 48 } as const;
export const RADIUS = { md: 6, lg: 8, full: 9999 } as const;
export const LINE = { singleLine: 20, title: 18, subtitle: 16, sectionLabel: 16 } as const;
export const SECTION_GAP = SPACING[2];
export const CONTROL_SM = { pointer: 28, touch: 32 } as const;
export const ROW_INSET = { desktop: SPACING[1.5], compact: SPACING[3] } as const;

function parseHex(hex: string): [number, number, number] | null {
  let body = hex.startsWith("#") ? hex.slice(1) : hex;
  if (body.length === 4) body = body.slice(0, 3);
  if (body.length === 8) body = body.slice(0, 6);
  if (!/^[0-9a-fA-F]+$/.test(body)) return null;
  if (body.length === 3) body = body.replace(/./g, (c) => c + c);
  if (body.length !== 6) return null;
  return [0, 2, 4].map((i) => Number.parseInt(body.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const luminance = ([r, g, b]: [number, number, number]) =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
const channel = (c: number) =>
  Math.min(255, Math.max(0, Math.round(c * 255)))
    .toString(16)
    .padStart(2, "0");

/** Paseo's stepContrast: move `hex` toward `toward` until it sits at `ratio` WCAG contrast. */
function stepContrast(hex: string, toward: string, ratio: number): string | null {
  const from = parseHex(hex);
  const goal = parseHex(toward);
  if (!from || !goal) return null;
  const fromL = luminance(from);
  const goalL = luminance(goal);
  if (goalL === fromL) return hex;
  const target = goalL > fromL ? ratio * (fromL + 0.05) - 0.05 : (fromL + 0.05) / ratio - 0.05;
  const amount = Math.min(1, Math.max(0, (target - fromL) / (goalL - fromL)));
  return `#${from
    .map((c, i) => channel(toSrgb(toLinear(c) + (toLinear(goal[i]!) - toLinear(c)) * amount)))
    .join("")}`;
}

export interface PaseoColors {
  surfaceHover: string;
  surfaceSelected: string;
  /** Chip, pill and match-highlight fill. */
  surface3: string;
  /** Hover wash on pills and small controls. */
  interactionHighlight: string;
}

/**
 * The plugin theme lacks Paseo's derived state colours, so derive them the same way the app
 * does. Theme colours that are not plain hex fall back to the nearest plugin surface.
 */
export function derivePaseoColors(theme: PluginTheme): PaseoColors {
  const { surface0, surface1, surface2, foreground } = theme.colors;
  const bg = parseHex(surface0);
  const fg = parseHex(foreground);
  const dark = bg && fg ? luminance(fg) > luminance(bg) : true;
  const steps = dark
    ? { hover: 1.11, selected: 1.245, surface3: 1.8 }
    : { hover: 1.11, selected: 1.21, surface3: 1.27 };
  return {
    surfaceHover: stepContrast(surface0, foreground, steps.hover) ?? surface1,
    surfaceSelected: stepContrast(surface0, foreground, steps.selected) ?? surface2,
    surface3: stepContrast(surface0, foreground, steps.surface3) ?? surface2,
    interactionHighlight: dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.06)",
  };
}
