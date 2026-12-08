import { describe, expect, it } from "vitest";
import {
  toNativeScene,
  type KiwiDocument,
} from "../../packages/snowy-engine/src/native";

const guid = (localID: number) => ({ sessionID: 0, localID });
const solid = {
  type: "SOLID",
  color: { r: 1, g: 1, b: 1, a: 1 },
  opacity: 1,
  visible: true,
  blendMode: "NORMAL",
};

function document(x: number, y: number): KiwiDocument {
  return {
    blobs: [],
    nodeChanges: [
      { guid: guid(0), type: "DOCUMENT" },
      { guid: guid(1), type: "CANVAS", parentIndex: { guid: guid(0) } },
      {
        guid: guid(2),
        type: "FRAME",
        name: "Page",
        parentIndex: { guid: guid(1) },
        size: { x: 400, y: 300 },
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        fillPaints: [solid],
      },
      {
        guid: guid(3),
        type: "FRAME",
        name: "Off-canvas",
        parentIndex: { guid: guid(2) },
        size: { x: 10, y: 10 },
        transform: { m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y },
        fillPaints: [solid],
      },
    ],
  } as unknown as KiwiDocument;
}

describe("toNativeScene geometry bounds", () => {
  it("clamps a finite coordinate beyond the scene bounds instead of failing the page", () => {
    const { nodes } = toNativeScene(document(-90_000_000, 5e9), {
      title: "T",
    });
    const far = nodes.find((n) => n.name === "Off-canvas");
    expect(far?.transform[2]).toBe(-1_000_000);
    expect(far?.transform[5]).toBe(1_000_000);
  });
  it("keeps ordinary coordinates exactly", () => {
    const { nodes } = toNativeScene(document(-250.5, 40), { title: "T" });
    const near = nodes.find((n) => n.name === "Off-canvas");
    expect(near?.transform[2]).toBe(-250.5);
    expect(near?.transform[5]).toBe(40);
  });
  it("replaces NaN and Infinity with zero", () => {
    const { nodes } = toNativeScene(document(Number.NaN, Infinity), {
      title: "T",
    });
    const odd = nodes.find((n) => n.name === "Off-canvas");
    expect(odd?.transform[2]).toBe(0);
    expect(odd?.transform[5]).toBe(0);
  });
});
