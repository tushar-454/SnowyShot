/**
 * Synthetic text: content the browser draws but that is not a DOM text node
 * (form values, placeholders, generated content, list markers). Each item is
 * laid out in an off-screen holder with the source styles so the converter can
 * turn it into a normal editable text layer, then it is attached to its host.
 */

/** A painted box behind generated text (a badge, a pill, a bordered icon). */
export interface BoxSpec {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Explicit outer size when the pseudo-element declares one. */
  width?: number;
  height?: number;
  fill?: string;
  stroke?: string;
  strokeWeight: number;
  radius: number;
  opacity: number;
}

export interface TextSpec {
  /** Element whose layer receives the text as a child. */
  host: Element;
  /** Root of the capture scope that owns the host. */
  scope: Element;
  /** "value", "::before", "::after", "::marker", "label", "text". */
  id: string;
  text: string;
  style: Record<string, string>;
  /** Wrap width in px. Undefined keeps the text on its natural line. */
  width?: number;
  name: string;
  /** Paint drawn behind the text, sized from the measured text. */
  box?: BoxSpec;
  /** Position relative to the host's border box, given the measured text box. */
  place: (
    size: { width: number; height: number },
    host: DOMRect,
  ) => {
    x: number;
    y: number;
  };
}

const textProperties = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-stretch",
  "font-variant-caps",
  "font-variant-numeric",
  "font-feature-settings",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-transform",
  "text-decoration-line",
  "text-decoration-color",
  "text-decoration-style",
  "text-align",
  "text-indent",
  "text-shadow",
  "direction",
  "unicode-bidi",
  "writing-mode",
] as const;

/** The text-related longhands of a computed style, ready for a synthetic element. */
export function textStyle(css: CSSStyleDeclaration, color = css.color) {
  const style: Record<string, string> = { color };
  for (const property of textProperties)
    style[property] = css.getPropertyValue(property);
  return style;
}

export class Holder {
  private readonly roots = new Map<Document, HTMLElement>();

  private rootFor(doc: Document) {
    let root = this.roots.get(doc);
    if (!root) {
      root = doc.createElement("div");
      root.setAttribute("data-snowyshot-host", "synthetic");
      root.setAttribute("aria-hidden", "true");
      root.style.cssText =
        "all:initial;position:fixed;left:0;top:0;width:0;height:0;overflow:visible;opacity:0;pointer-events:none;contain:layout style;";
      // The document element, not the body: structural selectors on the body's
      // children (`:last-child`) must not see the holder.
      doc.documentElement.append(root);
      this.roots.set(doc, root);
    }
    return root;
  }

  /** Attaches an element to the off-screen holder so it can be measured. */
  mount(doc: Document, element: HTMLElement) {
    this.rootFor(doc).append(element);
    return element;
  }

  add(doc: Document, spec: Pick<TextSpec, "text" | "style" | "width">) {
    const element = doc.createElement("div");
    const lines = spec.text.includes("\n");
    let css =
      "display:block;position:absolute;left:0;top:0;margin:0;padding:0;border:0;background:none;overflow:visible;box-sizing:content-box;opacity:1;transform:none;";
    css += spec.width
      ? `width:${spec.width}px;`
      : "width:max-content;max-width:none;";
    css += `white-space:${lines || spec.width ? "pre-wrap" : "pre"};overflow-wrap:break-word;`;
    for (const [name, value] of Object.entries(spec.style))
      if (value) css += `${name}:${value};`;
    element.style.cssText = css;
    element.textContent = spec.text;
    this.rootFor(doc).append(element);
    return element;
  }

  dispose() {
    for (const root of this.roots.values()) root.remove();
    this.roots.clear();
  }
}
