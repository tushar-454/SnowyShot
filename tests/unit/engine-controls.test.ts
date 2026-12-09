// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import {
  controlText,
  isSensitiveInput,
} from "../../packages/snowy-engine/src/audit";
import {
  maskText,
  visibleControlText,
} from "../../packages/snowy-engine/src/controls";

const style = (security = "none") =>
  ({ getPropertyValue: () => security }) as unknown as CSSStyleDeclaration;

function field(html: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  const element = host.firstElementChild;
  if (!element) throw new Error("no element");
  return element;
}

describe("sensitive fields", () => {
  test.each([
    ['<input type="password" value="p">', true],
    ['<input type="hidden" value="p">', true],
    ['<input autocomplete="cc-number" value="4111">', true],
    ['<input autocomplete="cc-exp-month" value="01">', true],
    ['<input autocomplete="one-time-code" value="123456">', true],
    ['<input autocomplete="new-password" value="x">', true],
    ['<input autocomplete="current-password" value="x">', true],
    ['<input autocomplete="shipping cc-csc" value="123">', true],
    ['<input type="text" value="Name">', false],
    ['<input type="email" autocomplete="email" value="a@b.c">', false],
    ["<textarea>note</textarea>", false],
  ])("%s -> %s", (html, expected) => {
    expect(isSensitiveInput(field(html))).toBe(expected);
  });
});

describe("what a control shows", () => {
  test("sensitive values become bullets and the real value never appears", () => {
    for (const html of [
      '<input type="password" value="hunter2-secret">',
      '<input autocomplete="cc-number" value="4111111111111111">',
      '<input autocomplete="one-time-code" value="987654">',
    ]) {
      const shown = visibleControlText(field(html), style(), false);
      expect(shown).toEqual({
        text: maskText,
        placeholder: false,
        masked: true,
      });
      expect(JSON.stringify(shown)).not.toMatch(/hunter2|4111|987654/);
    }
  });

  test("passwords stay masked even for trusted offline imports", () => {
    expect(
      visibleControlText(
        field('<input type="password" value="secret">'),
        style(),
        true,
      ),
    ).toMatchObject({ masked: true });
  });

  test("card and code fields are copied only when the caller opts in", () => {
    const card = field('<input autocomplete="cc-number" value="4111">');
    expect(visibleControlText(card, style(), false)?.masked).toBe(true);
    expect(visibleControlText(card, style(), true)).toMatchObject({
      text: "4111",
      masked: false,
    });
  });

  test("-webkit-text-security masks an otherwise ordinary field", () => {
    const shown = visibleControlText(
      field('<input type="text" value="visible">'),
      style("disc"),
      false,
    );
    expect(shown?.masked).toBe(true);
    expect(shown?.text).toBe(maskText);
  });

  test("an empty masked field shows its placeholder, not bullets", () => {
    expect(
      visibleControlText(
        field('<input type="password" placeholder="Password">'),
        style(),
        false,
      ),
    ).toEqual({ text: "Password", placeholder: true, masked: false });
  });

  test("ordinary values, placeholders and labels are copied as text", () => {
    expect(
      visibleControlText(field('<input value="Typed value">'), style(), false)
        ?.text,
    ).toBe("Typed value");
    expect(
      visibleControlText(field('<input placeholder="Search">'), style(), false),
    ).toMatchObject({
      text: "Search",
      placeholder: true,
    });
    expect(
      visibleControlText(field('<input type="submit">'), style(), false)?.text,
    ).toBe("Submit");
    expect(
      visibleControlText(
        field("<textarea>Line one\nLine two</textarea>"),
        style(),
        false,
      )?.text,
    ).toBe("Line one\nLine two");
    expect(
      visibleControlText(
        field(
          "<select><option>One</option><option selected>Two</option></select>",
        ),
        style(),
        false,
      )?.text,
    ).toBe("Two");
  });

  test("type=hidden and native-look controls produce no text", () => {
    expect(
      visibleControlText(
        field('<input type="hidden" value="x">'),
        style(),
        false,
      ),
    ).toBeUndefined();
    expect(
      visibleControlText(
        field('<input type="checkbox" checked>'),
        style(),
        false,
      ),
    ).toBeUndefined();
    expect(controlText(field('<input type="hidden" value="x">'))).toBe("");
  });
});
