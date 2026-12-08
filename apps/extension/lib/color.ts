import { converter, formatHex, parse } from "culori";
import type { Settings } from "./settings";

type DropperWindow = Window & {
  EyeDropper?: new () => {
    open(options: { signal: AbortSignal }): Promise<{ sRGBHex: string }>;
  };
};

export function pixelPicker() {
  return (window as DropperWindow).EyeDropper;
}

const toRgb = converter("rgb");
const toHsl = converter("hsl");
const round = (value: number) => Math.round(value * 100) / 100;

export function colorValue(value: string, format: Settings["colorFormat"]) {
  const rgb = toRgb(parse(value));
  if (!rgb) return value;
  if (format === "HEX") return formatHex(rgb);
  const alpha = round(rgb.alpha ?? 1);
  if (format === "RGB" || format === "RGBA") {
    const channels = [rgb.r, rgb.g, rgb.b]
      .map((channel) => Math.round(Math.max(0, Math.min(1, channel)) * 255))
      .join(", ");
    return format === "RGBA"
      ? `rgba(${channels}, ${alpha})`
      : `rgb(${channels})`;
  }
  const hsl = toHsl(rgb);
  const channels = `${round(hsl.h ?? 0)}, ${round(hsl.s * 100)}%, ${round(hsl.l * 100)}%`;
  return format === "HSLA" ? `hsla(${channels}, ${alpha})` : `hsl(${channels})`;
}
