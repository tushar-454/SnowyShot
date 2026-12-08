import type {
  NativeBundle,
  NativeNode,
} from "../../packages/snowy-engine/src/native";

type Matrix = [number, number, number, number, number, number];
const solid = (r: number, g: number, b: number) => ({
  type: "SOLID" as const,
  color: { r, g, b, a: 1 },
  opacity: 1,
  visible: true,
  blend: "NORMAL",
});
const common = (
  id: number,
  parent: number,
  name: string,
  width: number,
  height: number,
  x = 0,
  y = 0,
) => ({
  id,
  parent,
  name,
  visible: true,
  opacity: 1,
  blend: "PASS_THROUGH",
  transform: [1, 0, 0, 1, x, y] as Matrix,
  width,
  height,
});

/** A small valid scene: root frame > (card frame > text), image rectangle. */
export function sampleBundle(
  options: { withImage?: boolean; text?: string } = {},
): NativeBundle {
  const shape = {
    strokes: [],
    strokeWeight: 0,
    strokeAlign: "INSIDE" as const,
    effects: [],
    radii: [0, 0, 0, 0] as [number, number, number, number],
  };
  const nodes: NativeNode[] = [
    {
      type: "FRAME",
      ...common(0, -1, "Page / Desktop 1440", 1440, 900),
      ...shape,
      fills: [solid(1, 1, 1)],
      clips: true,
    },
    {
      type: "FRAME",
      ...common(1, 0, "Card", 400, 200, 40, 40),
      ...shape,
      radii: [12, 12, 12, 12],
      fills: [solid(0.95, 0.95, 1)],
      clips: false,
      layout: {
        mode: "VERTICAL",
        spacing: 8,
        wrap: false,
        padding: [16, 16, 16, 16],
        primaryAlign: "MIN",
        counterAlign: "MIN",
        primarySizing: "FIXED",
        counterSizing: "FIXED",
      },
    },
    {
      type: "TEXT",
      ...common(2, 1, "Title", 200, 24, 16, 16),
      characters: options.text ?? "Hello SnowyShot",
      font: { family: "Inter", style: "Bold", weight: 700, italic: false },
      size: 20,
      lineHeight: { unit: "AUTO" },
      letterSpacing: { unit: "PIXELS", value: 0 },
      hAlign: "LEFT",
      vAlign: "TOP",
      decoration: "NONE",
      textCase: "ORIGINAL",
      fills: [solid(0, 0, 0)],
      effects: [],
    },
  ];
  const assets: NativeBundle["assets"] = [];
  if (options.withImage) {
    nodes.push({
      type: "RECTANGLE",
      ...common(3, 0, "Image", 100, 100, 500, 40),
      ...shape,
      fills: [
        {
          type: "IMAGE",
          asset: 0,
          mode: "FILL",
          opacity: 1,
          visible: true,
          blend: "NORMAL",
        },
      ],
    });
    assets.push({
      id: 0,
      mime: "image/png",
      bytes: Uint8Array.from(
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4EIwMTAMEoBABzRAgPSZM6zAAAAAElFTkSuQmCC",
          "base64",
        ),
      ),
    });
  }
  return {
    scene: {
      version: 1,
      title: "Sample",
      count: nodes.length,
      roots: [0],
      assets: assets.map((a) => ({
        id: a.id,
        mime: a.mime,
        size: a.bytes.length,
      })),
    },
    nodes,
    assets,
  };
}

export const options = {
  autoLayout: true,
  colorStyles: false,
  textStyles: false,
  variables: false,
  components: false,
  scriptFallback: true,
  fontMap: {} as Record<string, string>,
  closeAfterImport: false,
};
