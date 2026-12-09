// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { resolveDomPath } from "../../packages/snowy-engine/src/trace";

describe("trace dom paths", () => {
  const root = document.createElement("div");
  root.innerHTML =
    "<section><p>one <b>two</b> three</p><p id=second>four</p></section><aside></aside>";

  test("the scope path is the root itself", () => {
    expect(resolveDomPath(root, ":scope")?.element).toBe(root);
  });

  test("follows nth-child indexes without querySelector", () => {
    const hit = resolveDomPath(
      root,
      ":scope > section:nth-child(1) > p:nth-child(2)",
    );
    expect(hit?.element.id).toBe("second");
  });

  test("text node suffixes are returned as an index", () => {
    const hit = resolveDomPath(
      root,
      ":scope > section:nth-child(1) > p:nth-child(1)::text[2]",
    );
    expect(hit?.element.localName).toBe("p");
    expect(hit?.textIndex).toBe(2);
    expect(hit?.element.childNodes[2]?.textContent).toBe(" three");
  });

  test("missing or malformed paths resolve to undefined", () => {
    expect(
      resolveDomPath(root, ":scope > section:nth-child(5)"),
    ).toBeUndefined();
    expect(resolveDomPath(root, "div > p")).toBeUndefined();
  });
});
