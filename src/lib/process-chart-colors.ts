import { lerpColors, parseColorToRgbChannels } from "@/lib/color-shift";
import type { ThemeProperties } from "@/lib/theme-types";
import type { NodeChartSpecArrow } from "@/lib/types";

function luminance(color: string) {
  const rgb = parseColorToRgbChannels(color.trim());
  if (!rgb) return 0.5;
  const linear = (n: number) => n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b);
}

/** Keep the theme ink when legible. Test both ends of a gradient. */
export function processInk(fill: string, preferred?: string, start = fill) {
  const a = luminance(fill);
  const b = start === fill ? a : luminance(start);
  const score = (ink: string) => {
    const l = luminance(ink);
    const contrast = (bg: number) => (Math.max(bg, l) + 0.05) / (Math.min(bg, l) + 0.05);
    return Math.min(contrast(a), contrast(b));
  };
  if (preferred && score(preferred) >= 4.5) return preferred;
  const dark = "#101827";
  return score(dark) >= score("#ffffff") ? dark : "#ffffff";
}

/** Pale surface themes use their stronger outline or line colour for the process itself. */
export function processThemePalette(props: ThemeProperties) {
  const background = props.backgroundStyle === "mesh_gradient"
    ? props.meshGradientPoints?.map((p) => p.color)
    : props.backgroundStyle === "gradient" ? props.backgroundColors : undefined;
  const surface = props.backgroundStyle === "none" ? undefined : background?.[0] ?? props.backgroundColor;
  const edge = props.borderStyle === "gradient" ? props.borderColors?.[0] : props.borderColor;
  const accent = (props.borderStyle !== "none" && edge) || props.lineColor;
  const surfaceRgb = surface ? parseColorToRgbChannels(surface) : null;
  const pale = surfaceRgb && Math.min(surfaceRgb.r, surfaceRgb.g, surfaceRgb.b) > 155;
  const useAccent = !surface || (pale && !!accent);
  const fill = (useAccent ? accent : surface) ?? props.textColor ?? "#64748b";
  const second = useAccent && props.borderStyle === "gradient" ? props.borderColors?.[1] : background?.[1];
  const start = second ? lerpColors(fill, second, 0.55) : fill;
  return { fill, start };
}

export function themeArrowChart(chart: NodeChartSpecArrow, props: ThemeProperties, hueStepDeg: number): NodeChartSpecArrow {
  const { fill, start } = processThemePalette(props);
  const rgb = parseColorToRgbChannels(fill);
  const neutral = rgb && Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b) < 6;
  return {
    ...chart,
    segmentFill: fill, segmentFillStart: start, segmentFillStyle: fill === start ? "solid" : "gradient",
    colorMode: neutral ? "hint" : "hue-step", hueStepDeg,
    segmentTextColor: props.textColor,
    // Drop preset swatches. New and reordered steps inherit the palette by position.
    items: chart.items.map(({ fill: _fill, textColor: _ink, ...item }) => item),
  };
}

export function processLabelColor(fill: string, preferred?: string) {
  const ink = preferred ?? fill;
  return luminance(ink) <= 0.18 ? ink : lerpColors(fill, "#101827", 0.62);
}
