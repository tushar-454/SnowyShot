// @vitest-environment jsdom
import { expect, test } from "vitest";
import { captureNames } from "../../packages/snowy-engine/src/scene";

test("names a capture from its resolved label before its own label or id", () => {
  document.body.innerHTML = `
    <span id="title">Client examples</span>
    <span id="detail">   December   </span>
    <section aria-labelledby="missing title detail" aria-label="Other" id="sample-list"></section>
  `;
  const section = document.querySelector("section")!;
  expect(captureNames(section, false, "example.com")).toEqual({
    title: "Client examples December",
    name: "Client examples December (SnowyShot — example.com)",
  });
  section.setAttribute("aria-labelledby", "missing");
  expect(captureNames(section, false, "example.com").title).toBe("Other");
  section.removeAttribute("aria-label");
  expect(captureNames(section, false, "example.com").title).toBe("Sample list");
  section.removeAttribute("id");
  expect(captureNames(section, false, "example.com").title).toBe("Section");
  expect(
    captureNames(document.createElement("div"), false, "Local file").title,
  ).toBe("Container");
});

test("retains the complete source suffix within the archive name limit", () => {
  const element = document.createElement("div");
  element.setAttribute("aria-label", ` ${"🗻".repeat(110)} `);
  const capture = captureNames(element, false, "example.com");
  expect(capture.name.endsWith(" (SnowyShot — example.com)")).toBe(true);
  expect(capture.name.length).toBeLessThanOrEqual(200);
  expect(capture.name.isWellFormed()).toBe(true);
  expect(capture.title.length).toBe(200);
});
