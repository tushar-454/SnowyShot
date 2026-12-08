import type { NativeEffect, NativePaint } from "@snowyshot/engine/native";

const blendModes = new Set([
  "PASS_THROUGH",
  "NORMAL",
  "DARKEN",
  "MULTIPLY",
  "LINEAR_BURN",
  "COLOR_BURN",
  "LIGHTEN",
  "SCREEN",
  "LINEAR_DODGE",
  "COLOR_DODGE",
  "OVERLAY",
  "SOFT_LIGHT",
  "HARD_LIGHT",
  "DIFFERENCE",
  "EXCLUSION",
  "HUE",
  "SATURATION",
  "COLOR",
  "LUMINOSITY",
]);

export function toBlendMode(mode: string): BlendMode {
  return blendModes.has(mode) ? (mode as BlendMode) : "NORMAL";
}

/** Layer blend modes accept `PASS_THROUGH`; paint blend modes do not. */
function toPaintBlend(mode: string): BlendMode {
  const value = toBlendMode(mode);
  return value === "PASS_THROUGH" ? "NORMAL" : value;
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Converts normalized paints to Plugin API paints. `images` maps asset ids to
 * image hashes created with `figma.createImage`. Paints whose image failed to
 * create are dropped, and `onSkip` is told.
 */
export function toPaints(
  paints: readonly NativePaint[],
  images: ReadonlyMap<number, string>,
  onSkip?: (reason: string) => void,
): Paint[] {
  const out: Paint[] = [];
  for (const paint of paints) {
    const common = {
      visible: paint.visible,
      blendMode: toPaintBlend(paint.blend),
    };
    if (paint.type === "SOLID") {
      out.push({
        type: "SOLID",
        color: { r: paint.color.r, g: paint.color.g, b: paint.color.b },
        opacity: clamp(paint.color.a * paint.opacity),
        ...common,
      });
    } else if (paint.type === "IMAGE") {
      const hash = images.get(paint.asset);
      if (!hash) {
        onSkip?.("An image fill could not be created.");
        continue;
      }
      if (paint.mode === "STRETCH") {
        out.push({
          type: "IMAGE",
          imageHash: hash,
          scaleMode: "CROP",
          imageTransform: [
            [1, 0, 0],
            [0, 1, 0],
          ],
          opacity: paint.opacity,
          ...common,
        });
      } else if (paint.mode === "TILE") {
        out.push({
          type: "IMAGE",
          imageHash: hash,
          scaleMode: "TILE",
          scalingFactor: paint.scale ?? 1,
          rotation: paint.rotation ?? 0,
          opacity: paint.opacity,
          ...common,
        });
      } else {
        out.push({
          type: "IMAGE",
          imageHash: hash,
          scaleMode: paint.mode,
          opacity: paint.opacity,
          ...common,
        });
      }
    } else {
      const [a, b, c, d, e, f] = paint.transform;
      out.push({
        type: paint.type,
        gradientTransform: [
          [a, b, c],
          [d, e, f],
        ],
        gradientStops: paint.stops.map((stop) => ({
          position: stop.position,
          color: stop.color,
        })),
        opacity: paint.opacity,
        ...common,
      });
    }
  }
  return out;
}

export function toEffects(effects: readonly NativeEffect[]): Effect[] {
  return effects.map((effect): Effect => {
    if (effect.type === "DROP_SHADOW") {
      return {
        type: "DROP_SHADOW",
        color: effect.color,
        offset: { x: effect.x, y: effect.y },
        radius: effect.radius,
        spread: effect.spread,
        visible: effect.visible,
        blendMode: toPaintBlend(effect.blend),
        showShadowBehindNode: effect.behind,
      };
    }
    if (effect.type === "INNER_SHADOW") {
      return {
        type: "INNER_SHADOW",
        color: effect.color,
        offset: { x: effect.x, y: effect.y },
        radius: effect.radius,
        spread: effect.spread,
        visible: effect.visible,
        blendMode: toPaintBlend(effect.blend),
      };
    }
    return {
      type: effect.type,
      radius: effect.radius,
      visible: effect.visible,
      blurType: "NORMAL",
    } as Effect;
  });
}
