import type { Coverage } from "./scene";

/**
 * Coverage audit: after conversion, every visibly rendered source element,
 * pseudo-element, form value and text run must be accounted for by a produced
 * layer, a raster fallback or a labelled placeholder. Anything else is reported
 * so a capture never silently loses content.
 *
 * The module has two halves. The DOM half (`auditDocument`) walks the source
 * the same way the converter does and classifies each item. The pure half
 * (`buildReport`, `summarize`, `compareGeometry`) turns records into a report
 * and is unit tested without a DOM.
 */

export type Representation =
  | "native"
  | "text"
  | "vector"
  | "image"
  | "raster"
  | "synthetic"
  | "placeholder"
  | "hidden"
  | "none";

export type ItemKind = "element" | "pseudo" | "text" | "embedded" | "value";

export interface AuditRecord {
  kind: ItemKind;
  selector: string;
  tag: string;
  group: string;
  representation: Representation;
  /** Why an item is `none`. */
  reason?: string;
  /**
   * The browser does not show this item (opacity 0, visibility hidden). It is
   * reported but not required: only `hidden` layers count for it.
   */
  invisible?: boolean;
}

export interface GeometryRecord {
  selector: string;
  tag: string;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export interface CoverageReport {
  eligible: number;
  represented: number;
  ratio: number;
  categories: Record<Representation, number>;
  byKind: Record<ItemKind, { eligible: number; represented: number }>;
  byGroup: Record<string, { eligible: number; unrepresented: number }>;
  /** Every unrepresented item. The scene keeps only the first few. */
  unrepresented: AuditRecord[];
  geometry: {
    compared: number;
    mismatched: number;
    mismatches: GeometryRecord[];
  };
  /** Items represented only as hidden layers (opacity 0 or visibility hidden). */
  hiddenLayers: number;
  /** Items the browser hides that produced no layer at all. */
  hiddenSkipped: number;
  durationMs: number;
}

const geometryTolerance = 2;

const representations: Representation[] = [
  "native",
  "text",
  "vector",
  "image",
  "raster",
  "synthetic",
  "placeholder",
  "hidden",
  "none",
];
const kinds: ItemKind[] = ["element", "pseudo", "text", "embedded", "value"];

function emptyReport(): CoverageReport {
  return {
    eligible: 0,
    represented: 0,
    ratio: 1,
    categories: Object.fromEntries(
      representations.map((name) => [name, 0]),
    ) as Record<Representation, number>,
    byKind: Object.fromEntries(
      kinds.map((name) => [name, { eligible: 0, represented: 0 }]),
    ) as CoverageReport["byKind"],
    byGroup: {},
    unrepresented: [],
    geometry: { compared: 0, mismatched: 0, mismatches: [] },
    hiddenLayers: 0,
    hiddenSkipped: 0,
    durationMs: 0,
  };
}

/** Pure: folds classified records and geometry comparisons into a report. */
export function buildReport(
  records: Iterable<AuditRecord>,
  geometry: { compared: number; mismatches: GeometryRecord[] } = {
    compared: 0,
    mismatches: [],
  },
): CoverageReport {
  const report = emptyReport();
  for (const record of records) {
    // Hidden content is informational, not eligible.
    if (record.invisible) {
      if (record.representation === "none") report.hiddenSkipped++;
      else {
        report.hiddenLayers++;
        report.categories.hidden++;
      }
      continue;
    }
    report.eligible++;
    report.categories[record.representation]++;
    report.byKind[record.kind].eligible++;
    const group = (report.byGroup[record.group] ??= {
      eligible: 0,
      unrepresented: 0,
    });
    group.eligible++;
    if (record.representation === "none") {
      // Counts stay exact; the itemized list is bounded for huge pages.
      if (report.unrepresented.length < 2000) report.unrepresented.push(record);
      group.unrepresented++;
    } else {
      report.represented++;
      report.byKind[record.kind].represented++;
    }
  }
  report.ratio = report.eligible ? report.represented / report.eligible : 1;
  report.geometry.compared = geometry.compared;
  report.geometry.mismatched = geometry.mismatches.length;
  report.geometry.mismatches = [...geometry.mismatches].sort(
    (a, b) => magnitude(b) - magnitude(a),
  );
  return report;
}

const magnitude = (item: GeometryRecord) =>
  Math.max(
    Math.abs(item.dx),
    Math.abs(item.dy),
    Math.abs(item.dw),
    Math.abs(item.dh),
  );

/** Pure: a bounded, schema-ready summary stored in `Scene.coverage`. */
export function summarize(report: CoverageReport): Coverage {
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    eligible: report.eligible,
    represented: report.represented,
    ratio: Math.round(report.ratio * 10_000) / 10_000,
    categories: {
      native: report.categories.native,
      text: report.categories.text,
      vector: report.categories.vector,
      image: report.categories.image,
      raster: report.categories.raster,
      synthetic: report.categories.synthetic,
      placeholder: report.categories.placeholder,
      hidden: report.categories.hidden,
      unrepresented: report.categories.none,
    },
    unrepresented: report.unrepresented.slice(0, 25).map((record) => ({
      selector: record.selector.slice(0, 200),
      tag: record.tag.slice(0, 40),
      reason: (record.reason ?? "no layer produced").slice(0, 160),
    })),
    geometry: {
      compared: report.geometry.compared,
      mismatched: report.geometry.mismatched,
      worst: report.geometry.mismatches.slice(0, 10).map((item) => ({
        selector: item.selector.slice(0, 200),
        dx: round(item.dx),
        dy: round(item.dy),
        dw: round(item.dw),
        dh: round(item.dh),
      })),
    },
  };
}

/** Pure: user-facing warnings for a report. Empty when everything was converted. */
export function coverageWarnings(report: CoverageReport): string[] {
  const warnings: string[] = [];
  if (report.categories.none) {
    const reasons = new Map<string, number>();
    for (const record of report.unrepresented)
      reasons.set(
        record.reason ?? "no layer produced",
        (reasons.get(record.reason ?? "no layer produced") ?? 0) + 1,
      );
    const top = [...reasons]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason, count]) => `${reason} (${count})`)
      .join("; ");
    warnings.push(
      `${report.categories.none} element(s) could not be converted: ${top}.`,
    );
  }
  if (report.geometry.mismatched)
    warnings.push(
      `${report.geometry.mismatched} layer(s) differ from the browser layout by more than ${geometryTolerance}px.`,
    );
  return warnings;
}

/** Pure: does a produced box match the measured source box? */
export function compareGeometry(
  expected: { x: number; y: number; width: number; height: number },
  actual: { x: number; y: number; width: number; height: number },
  tolerance = geometryTolerance,
) {
  const dx = actual.x - expected.x;
  const dy = actual.y - expected.y;
  const dw = actual.width - expected.width;
  const dh = actual.height - expected.height;
  const exceeds = [dx, dy, dw, dh].some((value) => Math.abs(value) > tolerance);
  return { dx, dy, dw, dh, exceeds };
}

export interface LayerBox {
  parent?: number;
  size?: { x: number; y: number };
  transform?: {
    m00: number;
    m01: number;
    m02: number;
    m10: number;
    m11: number;
    m12: number;
  };
}

/**
 * Pure: absolute position of every layer relative to its scope wrapper by
 * summing translations along the parent chain. Layers below a rotated, scaled
 * or skewed ancestor are flagged and excluded from comparison.
 */
export function absoluteBoxes(
  layers: ReadonlyMap<number, LayerBox>,
  stops: ReadonlySet<number>,
) {
  const result = new Map<
    number,
    {
      x: number;
      y: number;
      width: number;
      height: number;
      transformed: boolean;
    }
  >();
  const identity = (t: NonNullable<LayerBox["transform"]>) =>
    Math.abs(t.m00 - 1) < 1e-6 &&
    Math.abs(t.m11 - 1) < 1e-6 &&
    Math.abs(t.m01) < 1e-6 &&
    Math.abs(t.m10) < 1e-6;
  for (const id of layers.keys()) {
    if (result.has(id)) continue;
    const chain: number[] = [];
    let cursor: number | undefined = id;
    while (
      cursor !== undefined &&
      !result.has(cursor) &&
      !stops.has(cursor) &&
      chain.length < 4096
    ) {
      chain.push(cursor);
      cursor = layers.get(cursor)?.parent;
    }
    let base = { x: 0, y: 0, transformed: false };
    if (cursor !== undefined && result.has(cursor)) {
      const found = result.get(cursor);
      if (found)
        base = { x: found.x, y: found.y, transformed: found.transformed };
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const layerId = chain[i];
      if (layerId === undefined) continue;
      const layer = layers.get(layerId);
      const t = layer?.transform;
      const transformed = base.transformed || (t ? !identity(t) : false);
      base = {
        x: base.x + (t?.m02 ?? 0),
        y: base.y + (t?.m12 ?? 0),
        transformed,
      };
      result.set(layerId, {
        ...base,
        width: layer?.size?.x ?? 0,
        height: layer?.size?.y ?? 0,
      });
    }
  }
  return result;
}

/** Short, readable selector for a report: `section#s-flex > div.card > p`. */
export function describeElement(element: Element): string {
  const parts: string[] = [];
  let cursor: Element | null = element;
  for (let depth = 0; cursor && depth < 5; depth++) {
    let part = cursor.localName;
    if (cursor.id) {
      parts.unshift(`${part}#${CSS.escape(cursor.id)}`);
      break;
    }
    const names = Array.from(cursor.classList).slice(0, 2);
    if (names.length) part += `.${names.map((n) => CSS.escape(n)).join(".")}`;
    const parent: Element | null = cursor.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (child) => child.localName === cursor?.localName,
      );
      if (siblings.length > 1)
        part += `:nth-of-type(${siblings.indexOf(cursor) + 1})`;
    }
    parts.unshift(part);
    cursor = parent;
  }
  return parts.join(" > ");
}

const groupTags = new Set(["section", "header", "footer", "nav"]);

const nonRendering = new Set([
  "script",
  "style",
  "head",
  "template",
  "noscript",
  "meta",
  "link",
  "title",
  "base",
  "defs",
  "symbol",
  "clippath",
  "mask",
  "lineargradient",
  "radialgradient",
  "pattern",
  "marker",
  "filter",
  "stop",
  "desc",
  "metadata",
  "source",
  "track",
  "param",
  "area",
  "map",
  "datalist",
  "option",
  "optgroup",
  "br",
  "wbr",
  "slot",
  "tspan",
  "textpath",
  "use",
]);

const isNonRendering = (element: Element) =>
  nonRendering.has(element.localName.toLowerCase());

const transparent = (value: string) =>
  value === "transparent" ||
  /^rgba\([^,]+, [^,]+, [^,]+, 0(?:\.0+)?\)$/.test(value) ||
  value === "";

const replacedTags = new Set([
  "img",
  "canvas",
  "video",
  "object",
  "embed",
  "iframe",
  "frame",
  "audio",
  "progress",
  "meter",
  "input",
  "textarea",
  "select",
  "button",
]);

/**
 * Does the element draw anything of its own (not counting children)? A pure
 * layout wrapper with no paint and no text is not eligible: Figma has no use
 * for it and it is acceptable for a converter to omit it.
 */
function paintsOwnBox(element: Element, css: CSSStyleDeclaration) {
  const tag = element.localName.toLowerCase();
  if (tag === "input" && (element as HTMLInputElement).type === "hidden")
    return false;
  if (replacedTags.has(tag)) return true;
  if (element.namespaceURI === "http://www.w3.org/2000/svg") {
    if (tag === "svg") return true;
    if (tag === "text") return true;
    return (
      (css.fill !== "none" && !transparent(css.fill)) ||
      (css.stroke !== "none" && css.strokeWidth !== "0px")
    );
  }
  if (!transparent(css.backgroundColor)) return true;
  if (css.backgroundImage !== "none") return true;
  if (css.boxShadow !== "none") return true;
  if (css.outlineStyle !== "none" && css.outlineWidth !== "0px") return true;
  for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
    if (
      css[`border${side}Style`] !== "none" &&
      css[`border${side}Style`] !== "hidden" &&
      css[`border${side}Width`] !== "0px" &&
      !transparent(css[`border${side}Color`])
    )
      return true;
  }
  return false;
}

/** The visually-hidden idiom: `clip: rect(0 0 0 0)` or `clip-path: inset(50%)`. */
export function isClippedAway(css: CSSStyleDeclaration) {
  if (css.position !== "absolute" && css.position !== "fixed") return false;
  if (
    /^rect\(\s*0(?:px)?[ ,]+0(?:px)?[ ,]+0(?:px)?[ ,]+0(?:px)?\s*\)$/.test(
      css.clip,
    )
  )
    return true;
  return /^inset\((?:50|100)%\)$/.test(css.clipPath);
}

export type OwnLayer = {
  representation: Exclude<Representation, "none" | "hidden">;
  /** Trace kind, so elements converted as text cover their text nodes. */
  kind: string;
};

export interface AuditSources {
  /** Capture roots followed by embedded scope roots (shadow children, frame bodies). */
  scopes: readonly Element[];
  style: (element: Element) => CSSStyleDeclaration;
  pseudo: (
    element: Element,
    which: "::before" | "::after",
  ) => CSSStyleDeclaration;
  /** Elements that own a layer, from the converter trace. */
  own: ReadonlyMap<Element, OwnLayer>;
  /** Text nodes that reached a TEXT layer. */
  textNodes: ReadonlySet<Text>;
  /** Synthetic layers by element: "::before", "::after", "::marker", "value", "control". */
  synthetic: ReadonlyMap<Element, ReadonlySet<string>>;
  /** Elements whose own box is a raster fallback; descendants are not walked. */
  rasterRoots: ReadonlySet<Element>;
  /** Hosts replaced by a labelled placeholder layer. */
  placeholders: ReadonlySet<Element>;
  /** Hosts whose content was embedded (shadow roots, same-origin frames). */
  embedded: ReadonlySet<Element>;
  /** Elements represented as hidden layers. */
  hidden: ReadonlySet<Element>;
  /** Analyzer reasons for items it chose not to convert. */
  reasons: ReadonlyMap<Element, string>;
  signal?: AbortSignal;
}

const sensitiveTypes = new Set(["password", "hidden"]);
const textLikeInputs = new Set([
  "text",
  "search",
  "email",
  "url",
  "tel",
  "number",
  "password",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "submit",
  "button",
  "reset",
  "",
]);

/** Text shown by a form control, or "" when it has none. */
export function controlText(element: Element): string {
  const tag = element.localName;
  if (tag === "textarea") {
    const area = element as HTMLTextAreaElement;
    return area.value || area.placeholder || "";
  }
  if (tag === "select") {
    const select = element as HTMLSelectElement;
    return Array.from(select.selectedOptions)
      .map((option) => option.label || option.text)
      .join(", ");
  }
  if (tag === "input") {
    const input = element as HTMLInputElement;
    const type = (input.type || "text").toLowerCase();
    if (!textLikeInputs.has(type) || type === "hidden") return "";
    return input.value || input.placeholder || "";
  }
  return "";
}

export const isSensitiveInput = (element: Element) => {
  if (element.localName !== "input") return false;
  const input = element as HTMLInputElement;
  const type = (input.type || "text").toLowerCase();
  if (sensitiveTypes.has(type)) return true;
  return /\b(cc-[a-z-]+|one-time-code|new-password|current-password)\b/i.test(
    input.getAttribute("autocomplete") ?? "",
  );
};

const nativeControls = new Set([
  "checkbox",
  "radio",
  "range",
  "color",
  "file",
  "image",
]);

interface Inherited {
  reason?: string;
  invisible: boolean;
  /** Nearest section-like ancestor id, found while walking down. */
  group?: string;
}

/**
 * Walks the source the way the converter does and classifies every eligible
 * item. Never mutates the page. Yields to the event loop between chunks.
 */
export async function auditDocument(sources: AuditSources) {
  const records: AuditRecord[] = [];
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve));
  let visited = 0;
  for (const scope of sources.scopes) {
    const stack: { element: Element; inherited: Inherited }[] = [
      { element: scope, inherited: { invisible: false } },
    ];
    while (stack.length) {
      sources.signal?.throwIfAborted();
      if (++visited % 400 === 0) await pause();
      const item = stack.pop();
      if (!item) break;
      const { element } = item;
      if (
        isNonRendering(element) ||
        element.hasAttribute("data-snowyshot-host")
      )
        continue;
      const css = sources.style(element);
      if (css.display === "none") continue;
      const inherited: Inherited = { ...item.inherited };
      const own = sources.own.get(element);
      const analyzerReason = sources.reasons.get(element);
      if (analyzerReason) inherited.reason = analyzerReason;
      // Opacity multiplies down the tree. Visibility is inherited, so the
      // computed value already reflects a descendant that turns it back on.
      if (css.opacity === "0" || isClippedAway(css)) inherited.invisible = true;
      const effectivelyInvisible =
        inherited.invisible || css.visibility === "hidden";

      if (groupTags.has(element.localName) && element.id)
        inherited.group = element.id;
      const group = inherited.group ?? "page";
      // Selectors are only read for the few items that are reported, so they
      // are computed on demand rather than for every element.
      let selector: string | undefined;
      const describe = () => (selector ??= describeElement(element));
      const reasonFor = (fallback: string) =>
        inherited.reason ?? analyzerReason ?? fallback;
      const rep = (
        kind: ItemKind,
        representation: Representation,
        reason?: string,
        suffix = "",
      ) => {
        records.push({
          kind,
          get selector() {
            return describe() + suffix;
          },
          tag: element.localName,
          group,
          representation,
          reason,
          invisible: effectivelyInvisible || undefined,
        });
      };

      if (sources.rasterRoots.has(element)) {
        rep("element", "raster");
        continue;
      }

      const rect = element.getBoundingClientRect();
      const boxed = rect.width > 0 && rect.height > 0;
      const tag = element.localName;
      const paints = boxed && paintsOwnBox(element, css);
      const ownLayerText = own?.kind === "text";
      let hasText = false;
      if (boxed || css.display === "contents" || tag === "html") {
        for (const node of element.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim())
            continue;
          hasText = true;
          const textRepresented =
            sources.textNodes.has(node as Text) ||
            ownLayerText ||
            own?.kind === "form-with-placeholder";
          if (effectivelyInvisible || css.visibility === "hidden") {
            const hiddenRep: Representation = textRepresented
              ? "hidden"
              : "none";
            rep(
              "text",
              hiddenRep,
              textRepresented ? undefined : reasonFor("hidden text skipped"),
              ":text",
            );
            continue;
          }
          const range = element.ownerDocument.createRange();
          range.selectNodeContents(node);
          const box = range.getBoundingClientRect();
          if (box.width <= 0 || box.height <= 0) continue;
          rep(
            "text",
            textRepresented ? "text" : "none",
            textRepresented ? undefined : reasonFor("text not converted"),
            ":text",
          );
        }
      }

      // The element's own box.
      if (paints || (hasText && !own)) {
        const synth = sources.synthetic.get(element);
        const isControl =
          tag === "input" || tag === "textarea" || tag === "select";
        let representation: Representation = "none";
        if (own) representation = own.representation;
        else if (hasText && !paints) representation = "text";
        if (representation === "text" && !own && !paints) {
          // Text-only inline element merged into its text layer(s).
          const allText = Array.from(element.childNodes).every(
            (node) =>
              node.nodeType !== Node.TEXT_NODE ||
              !node.textContent?.trim() ||
              sources.textNodes.has(node as Text),
          );
          if (!allText) representation = "none";
        }
        if (!own && synth?.size) representation = "synthetic";
        if (sources.placeholders.has(element)) representation = "placeholder";
        if (!own && !synth?.size && representation === "none") {
          // A wrapper with only descendants' text and no paint is not eligible.
        }
        if (paints || representation === "none")
          rep(
            "element",
            effectivelyInvisible && own && sources.hidden.has(element)
              ? "hidden"
              : representation,
            representation === "none"
              ? reasonFor("no layer produced")
              : undefined,
          );
        if (isControl && representation !== "none") {
          const text = controlText(element);
          if (text) {
            const ok =
              synth?.has("value") ||
              (own?.kind === "form-with-placeholder" &&
                !(element as HTMLInputElement).value &&
                !isSensitiveInput(element));
            if (!effectivelyInvisible)
              rep(
                "value",
                ok ? "synthetic" : "none",
                ok ? undefined : "form control value not converted",
                ":value",
              );
          } else if (
            tag === "input" &&
            nativeControls.has((element as HTMLInputElement).type) &&
            !effectivelyInvisible
          ) {
            const ok =
              synth?.has("control") || sources.rasterRoots.has(element);
            rep(
              "value",
              ok ? "synthetic" : "none",
              ok ? undefined : "native control state not converted",
              ":control",
            );
          }
        }
        if (
          (tag === "iframe" || tag === "frame") &&
          boxed &&
          !effectivelyInvisible
        ) {
          const representation: Representation = sources.embedded.has(element)
            ? "native"
            : sources.placeholders.has(element)
              ? "placeholder"
              : "none";
          rep(
            "embedded",
            representation,
            representation === "none"
              ? "frame content not captured"
              : undefined,
            ":content",
          );
        }
      }

      // Generated content.
      if (boxed || css.display === "contents") {
        const synth = sources.synthetic.get(element);
        for (const which of ["::before", "::after"] as const) {
          const generated = sources.pseudo(element, which);
          const content = generated.content;
          if (
            content === "none" ||
            content === "normal" ||
            generated.display === "none" ||
            generated.visibility === "hidden" ||
            generated.opacity === "0"
          )
            continue;
          const hasContentText = content !== '""' && content !== "''";
          const paintsPseudo =
            !transparent(generated.backgroundColor) ||
            generated.backgroundImage !== "none" ||
            generated.boxShadow !== "none" ||
            (generated.borderTopStyle !== "none" &&
              generated.borderTopWidth !== "0px");
          if (!hasContentText && !paintsPseudo) continue;
          const ok = synth?.has(which);
          rep(
            "pseudo",
            ok ? "synthetic" : "none",
            ok ? undefined : "pseudo-element not converted",
            which,
          );
        }
        if (css.display === "list-item" && css.listStyleType !== "none") {
          const ok = synth?.has("::marker");
          rep(
            "pseudo",
            ok ? "synthetic" : "none",
            ok ? undefined : "list marker not converted",
            "::marker",
          );
        }
      }

      for (let i = element.children.length - 1; i >= 0; i--) {
        const child = element.children.item(i);
        if (child)
          stack.push({
            element: child,
            inherited: {
              reason: inherited.reason,
              invisible: inherited.invisible,
              group: inherited.group,
            },
          });
      }
    }
  }
  return records;
}

export interface ResolvedEntry {
  guid: number;
  kind: string;
  tag: string;
  rect: { x: number; y: number; width: number; height: number };
  /** Index of the capture scope the entry belongs to. */
  scope: number;
  /** True for the scope's own root element. */
  root: boolean;
  /** Reported with the geometry mismatch. */
  selector: () => string;
  /** The converter intentionally places the layer elsewhere (fixed, transformed). */
  exempt: boolean;
}

/**
 * Pure: compares each produced layer's box with the browser's measured box,
 * relative to its scope root so wrapper offsets and body margins cancel out.
 */
export function compareTrace(
  entries: readonly ResolvedEntry[],
  layers: ReadonlyMap<number, LayerBox>,
  tolerance = geometryTolerance,
) {
  const boxes = absoluteBoxes(layers, new Set());
  const anchors = new Map<number, ResolvedEntry>();
  for (const entry of entries) if (entry.root) anchors.set(entry.scope, entry);
  let compared = 0;
  const mismatches: GeometryRecord[] = [];
  for (const entry of entries) {
    if (entry.root || entry.exempt) continue;
    const anchor = anchors.get(entry.scope);
    const anchorBox = anchor && boxes.get(anchor.guid);
    const box = boxes.get(entry.guid);
    if (
      !anchor ||
      !anchorBox ||
      !box ||
      box.transformed ||
      anchorBox.transformed
    )
      continue;
    compared++;
    const result = compareGeometry(
      {
        x: anchorBox.x + (entry.rect.x - anchor.rect.x),
        y: anchorBox.y + (entry.rect.y - anchor.rect.y),
        width: entry.rect.width,
        height: entry.rect.height,
      },
      box,
      tolerance,
    );
    if (result.exceeds)
      mismatches.push({
        selector: entry.selector(),
        tag: entry.tag,
        dx: result.dx,
        dy: result.dy,
        dw: result.dw,
        dh: result.dh,
      });
  }
  return { compared, mismatches };
}
