import { controlText, isSensitiveInput } from "./audit";
import { textStyle, type TextSpec } from "./synthetic";

/**
 * Form controls draw their value, placeholder or label outside the DOM text
 * tree. This turns each control into text specs for the converter. Sensitive
 * fields (passwords, hidden inputs, card numbers, one-time codes, fields using
 * `-webkit-text-security`) are replaced by a fixed run of bullets and their
 * real value is never read into a layer.
 */

/** Fixed length so the mask never reveals how long the real value is. */
export const maskText = "•".repeat(8);

const px = (value: string) => Number.parseFloat(value) || 0;

/** Controls whose native look is drawn as a raster, not as text. */
const nativeLookTypes = new Set([
  "checkbox",
  "radio",
  "range",
  "color",
  "file",
]);

export const isNativeLook = (element: Element) =>
  (element.localName === "input" &&
    nativeLookTypes.has((element as HTMLInputElement).type)) ||
  element.localName === "progress" ||
  element.localName === "meter";

const buttonTypes = new Set(["button", "submit", "reset", "image"]);

function formatTemporal(input: HTMLInputElement): string {
  const value = input.value;
  if (!value) return "";
  const locale = input.ownerDocument.documentElement.lang || undefined;
  try {
    switch (input.type) {
      case "date":
        return new Intl.DateTimeFormat(locale, { timeZone: "UTC" }).format(
          new Date(`${value}T00:00:00Z`),
        );
      case "time":
        return new Intl.DateTimeFormat(locale, {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "UTC",
        }).format(new Date(`1970-01-01T${value}:00Z`));
      case "datetime-local":
        return new Intl.DateTimeFormat(locale, {
          dateStyle: "short",
          timeStyle: "short",
          timeZone: "UTC",
        }).format(new Date(`${value}:00Z`));
      default:
        return value;
    }
  } catch {
    return value;
  }
}

/** The text a control shows, or undefined when it shows none. */
export function visibleControlText(
  element: Element,
  css: CSSStyleDeclaration,
  includeFields: boolean,
): { text: string; placeholder: boolean; masked: boolean } | undefined {
  const tag = element.localName;
  const masked =
    !includeFields &&
    (isSensitiveInput(element) ||
      (css.getPropertyValue("-webkit-text-security") || "none") !== "none");
  if (tag === "input") {
    const input = element as HTMLInputElement;
    const type = (input.type || "text").toLowerCase();
    if (type === "hidden" || nativeLookTypes.has(type)) return undefined;
    if (masked && type !== "hidden") {
      if (!input.value && input.placeholder)
        return { text: input.placeholder, placeholder: true, masked: false };
      return input.value
        ? { text: maskText, placeholder: false, masked: true }
        : undefined;
    }
    if (type === "password") {
      if (!input.value && input.placeholder)
        return { text: input.placeholder, placeholder: true, masked: false };
      return input.value
        ? { text: maskText, placeholder: false, masked: true }
        : undefined;
    }
    if (buttonTypes.has(type)) {
      const label =
        input.value ||
        (type === "submit" ? "Submit" : type === "reset" ? "Reset" : "");
      return label
        ? { text: label, placeholder: false, masked: false }
        : undefined;
    }
    const value = formatTemporal(input);
    if (value) return { text: value, placeholder: false, masked: false };
    if (input.placeholder)
      return { text: input.placeholder, placeholder: true, masked: false };
    return undefined;
  }
  if (tag === "textarea") {
    const area = element as HTMLTextAreaElement;
    if (masked)
      return area.value
        ? { text: maskText, placeholder: false, masked: true }
        : undefined;
    if (area.value)
      return { text: area.value, placeholder: false, masked: false };
    return area.placeholder
      ? { text: area.placeholder, placeholder: true, masked: false }
      : undefined;
  }
  if (tag === "select") {
    const select = element as HTMLSelectElement;
    if (select.multiple || select.size > 1)
      return {
        text: Array.from(select.options)
          .slice(0, Math.max(select.size, 1))
          .map((option) => option.label || option.text)
          .join("\n"),
        placeholder: false,
        masked: false,
      };
    const text = controlText(element);
    return text ? { text, placeholder: false, masked: false } : undefined;
  }
  return undefined;
}

/**
 * Text spec for a text-like control, positioned inside its content box the way
 * the browser aligns it. Returns undefined when the control shows no text.
 */
export function controlSpec(
  element: Element,
  css: CSSStyleDeclaration,
  scope: Element,
  includeFields: boolean,
): { spec: TextSpec; masked: boolean } | undefined {
  const shown = visibleControlText(element, css, includeFields);
  if (!shown) return undefined;
  const tag = element.localName;
  const multiline =
    tag === "textarea" || (tag === "select" && shown.text.includes("\n"));
  const placeholderColor = shown.placeholder
    ? getComputedStyle(element, "::placeholder").color
    : css.color;
  const style = textStyle(css, placeholderColor);
  const paddingLeft = px(css.paddingLeft);
  const paddingRight = px(css.paddingRight);
  const paddingTop = px(css.paddingTop);
  const paddingBottom = px(css.paddingBottom);
  const borderLeft = px(css.borderLeftWidth);
  const borderRight = px(css.borderRightWidth);
  const borderTop = px(css.borderTopWidth);
  const borderBottom = px(css.borderBottomWidth);
  const rtl = css.direction === "rtl";
  const input = element as HTMLInputElement;
  const centered =
    tag === "input" && buttonTypes.has((input.type || "").toLowerCase());
  return {
    masked: shown.masked,
    spec: {
      host: element,
      scope,
      id: "value",
      text: shown.text,
      style,
      width: multiline
        ? Math.max(
            1,
            element.getBoundingClientRect().width -
              paddingLeft -
              paddingRight -
              borderLeft -
              borderRight,
          )
        : undefined,
      name: shown.placeholder
        ? "Placeholder"
        : shown.masked
          ? "Masked value"
          : "Value",
      place(size, rect) {
        const contentWidth =
          rect.width - paddingLeft - paddingRight - borderLeft - borderRight;
        const contentHeight =
          rect.height - paddingTop - paddingBottom - borderTop - borderBottom;
        const align = centered ? "center" : css.textAlign;
        let x = borderLeft + paddingLeft;
        if (align === "center") x += (contentWidth - size.width) / 2;
        else if (
          align === "right" ||
          (align === "end" && !rtl) ||
          (align === "start" && rtl)
        )
          x += contentWidth - size.width;
        if (size.width > contentWidth && !multiline)
          x = borderLeft + paddingLeft;
        const y =
          tag === "textarea" || multiline
            ? borderTop + paddingTop
            : borderTop + paddingTop + (contentHeight - size.height) / 2;
        return { x, y };
      },
    },
  };
}
