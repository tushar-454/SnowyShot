import {
  generate,
  parse,
  walk,
  List,
  type Atrule,
  type CssNode,
  type ListItem,
  type WalkContext,
} from "css-tree";
import {
  assetDataUri,
  checkedDataUri,
  classifyUrl,
  limits,
  type AssetKind,
  type AssetResolver,
  type Warn,
} from "./policy";

export type ColorScheme = "light" | "dark";

export interface CssContext {
  resolver: AssetResolver;
  scheme: ColorScheme;
  warn: Warn;
  /** Mutable counters shared by one document. */
  state: { stylesheets: number; blocked: number; inlined: number };
}

const blocked = "data:,";

/**
 * Resolves a URL found in CSS to a self-contained `data:` URI. Returns
 * `undefined` when the reference must be blocked.
 */
function resolveCssUrl(
  raw: string,
  base: string,
  kind: AssetKind,
  ctx: CssContext,
): string | undefined {
  switch (classifyUrl(raw)) {
    case "fragment":
      return raw;
    case "data": {
      const ok = checkedDataUri(raw, kind);
      if (!ok) ctx.warn("A CSS data URI with an unsupported type was blocked.");
      return ok;
    }
    case "relative": {
      const asset = ctx.resolver.asset(raw, base);
      const uri = asset && assetDataUri(asset, kind);
      if (uri) {
        ctx.state.inlined++;
        return uri;
      }
      ctx.warn(`A local CSS resource was not found: ${raw.slice(0, 120)}`);
      return undefined;
    }
    default:
      ctx.warn(
        `A remote CSS resource was blocked to keep the import offline: ${raw.slice(0, 120)}`,
      );
      return undefined;
  }
}

function mediaFeature(node: CssNode, scheme: ColorScheme) {
  // `Feature` nodes carry `name` and `value`. The condition is replaced by an
  // always-true or always-false width query so the forced scheme applies.
  const feature = node as unknown as {
    name: string;
    value: CssNode | null;
  };
  if (feature.name !== "prefers-color-scheme") return;
  const wanted =
    feature.value?.type === "Identifier" && feature.value.name === scheme;
  feature.name = "min-width";
  feature.value = {
    type: "Dimension",
    value: wanted ? "0" : "99999999",
    unit: "px",
  };
}

function rewriteTree(ast: CssNode, base: string, ctx: CssContext) {
  walk(ast, {
    enter(
      this: WalkContext,
      node: CssNode,
      item: ListItem<CssNode>,
      list: List<CssNode>,
    ) {
      if (node.type === "Feature") {
        mediaFeature(node, ctx.scheme);
        return;
      }
      if (node.type === "Declaration") {
        const property = node.property.toLowerCase();
        const text = generate(node.value);
        if (
          property === "behavior" ||
          property === "-moz-binding" ||
          /expression\s*\(|javascript:/i.test(text)
        ) {
          ctx.warn("An unsafe CSS declaration was removed.");
          if (list && item) list.remove(item);
        }
        return;
      }
      const inFont = this.atrule?.name.toLowerCase() === "font-face";
      const kind: AssetKind = inFont ? "font" : "image";
      if (node.type === "Url") {
        const resolved = resolveCssUrl(node.value, base, kind, ctx);
        if (!resolved) ctx.state.blocked++;
        node.value = resolved ?? blocked;
      } else if (node.type === "Function") {
        const name = node.name.toLowerCase();
        if (name === "image-set" || name === "-webkit-image-set") {
          node.children.forEach((child: CssNode) => {
            if (child.type !== "String") return;
            const resolved = resolveCssUrl(child.value, base, "image", ctx);
            if (!resolved) ctx.state.blocked++;
            child.value = resolved ?? blocked;
          });
        }
      }
    },
  });
}

function parseSheet(text: string) {
  return parse(text, {
    parseValue: true,
    parseAtrulePrelude: true,
    parseRulePrelude: true,
    onParseError: () => undefined,
  });
}

function importTarget(rule: Atrule) {
  const first =
    rule.prelude?.type === "AtrulePrelude" ? rule.prelude.children.first : null;
  if (!first) return undefined;
  const url =
    first.type === "Url"
      ? first.value
      : first.type === "String"
        ? first.value
        : undefined;
  const rest = new List<CssNode>();
  if (rule.prelude?.type === "AtrulePrelude") {
    let skipped = false;
    rule.prelude.children.forEach((child) => {
      if (!skipped) {
        skipped = true;
        return;
      }
      // `layer()` and `supports()` modifiers are not reproduced.
      if (child.type === "Function" && /^(layer|supports)$/i.test(child.name))
        return;
      rest.appendData(child);
    });
  }
  return { url, media: mediaText(rest) };
}

function mediaText(nodes: List<CssNode>) {
  const parts: string[] = [];
  nodes.forEach((node) => parts.push(generate(node)));
  return parts.join(" ").trim();
}

/** Returns sanitized CSS text with imports inlined and all URLs resolved. */
export function processStylesheet(
  text: string,
  base: string,
  ctx: CssContext,
  depth = 0,
): string {
  const ast = parseSheet(text);
  if (ast.type === "StyleSheet") {
    const top = new List<CssNode>();
    ast.children.forEach((child) => {
      if (child.type === "Atrule" && child.name.toLowerCase() === "import") {
        const target = importTarget(child);
        if (
          !target?.url ||
          depth >= limits.importDepth ||
          ctx.state.stylesheets >= limits.stylesheets
        ) {
          ctx.warn("A CSS @import could not be inlined.");
          return;
        }
        const kind = classifyUrl(target.url);
        if (kind === "data") {
          const match = /^data:text\/css(?:;[^,]*)?,(.*)$/is.exec(target.url);
          if (!match?.[1]) {
            ctx.warn("A CSS @import data URI was blocked.");
            return;
          }
          const body = /;base64/i.test(target.url)
            ? atob(match[1])
            : decodeURIComponent(match[1]);
          ctx.state.stylesheets++;
          wrap(
            top,
            processStylesheet(body, base, ctx, depth + 1),
            target.media,
          );
          return;
        }
        const sheet =
          kind === "relative"
            ? ctx.resolver.stylesheet(target.url, base)
            : undefined;
        if (!sheet) {
          ctx.warn(
            kind === "relative"
              ? `A local CSS @import was not found: ${target.url.slice(0, 120)}`
              : `A remote CSS @import was blocked to keep the import offline: ${target.url.slice(0, 120)}`,
          );
          ctx.state.blocked++;
          return;
        }
        ctx.state.stylesheets++;
        wrap(
          top,
          processStylesheet(sheet.text, sheet.path, ctx, depth + 1),
          target.media,
        );
        return;
      }
      top.appendData(child);
    });
    ast.children = top;
  }
  rewriteTree(ast, base, ctx);
  return generate(ast);
}

function wrap(into: List<CssNode>, css: string, media: string | undefined) {
  const inner = parseSheet(media ? `@media ${media}{${css}}` : css);
  if (inner.type === "StyleSheet")
    inner.children.forEach((c) => into.appendData(c));
}

/** Sanitizes the declarations in an inline `style` attribute. */
export function processDeclarations(
  text: string,
  base: string,
  ctx: CssContext,
) {
  const ast = parse(text, {
    context: "declarationList",
    parseValue: true,
    onParseError: () => undefined,
  });
  rewriteTree(ast, base, ctx);
  return generate(ast);
}
