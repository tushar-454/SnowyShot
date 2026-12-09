/**
 * Pure helpers for CSS generated content: `content` parsing, counters,
 * quotes and list markers. No DOM access, so they are unit tested directly.
 */

export type ContentToken =
  | { type: "string"; value: string }
  | { type: "counter"; name: string; style: string }
  | { type: "counters"; name: string; separator: string; style: string }
  | { type: "quote"; kind: "open" | "close" | "no-open" | "no-close" }
  | { type: "url"; value: string }
  | { type: "unsupported"; value: string };

const unescapeCss = (value: string) =>
  value.replaceAll(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex, char) =>
    hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : (char ?? ""),
  );

/** Splits a computed `content` value into tokens. Never throws. */
export function parseContent(value: string): ContentToken[] {
  const tokens: ContentToken[] = [];
  let rest = value.trim();
  while (rest) {
    const quoted =
      /^"((?:[^"\\]|\\.)*)"\s*/.exec(rest) ??
      /^'((?:[^'\\]|\\.)*)'\s*/.exec(rest);
    if (quoted) {
      tokens.push({ type: "string", value: unescapeCss(quoted[1] ?? "") });
      rest = rest.slice(quoted[0].length);
      continue;
    }
    const call =
      /^([a-z-]+)\(((?:[^()"']|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*)\)\s*/i.exec(
        rest,
      );
    if (call) {
      const name = (call[1] ?? "").toLowerCase();
      const args = splitArgs(call[2] ?? "");
      if (name === "counter" && args[0])
        tokens.push({
          type: "counter",
          name: args[0],
          style: args[1] ?? "decimal",
        });
      else if (name === "counters" && args[0])
        tokens.push({
          type: "counters",
          name: args[0],
          separator: unquote(args[1] ?? ""),
          style: args[2] ?? "decimal",
        });
      else if (name === "url")
        tokens.push({ type: "url", value: unquote((call[2] ?? "").trim()) });
      else tokens.push({ type: "unsupported", value: call[0].trim() });
      rest = rest.slice(call[0].length);
      continue;
    }
    const keyword =
      /^(open-quote|close-quote|no-open-quote|no-close-quote)\s*/i.exec(rest);
    if (keyword) {
      const word = (keyword[1] ?? "").toLowerCase();
      tokens.push({
        type: "quote",
        kind: word.replace("-quote", "") as
          "open" | "close" | "no-open" | "no-close",
      });
      rest = rest.slice(keyword[0].length);
      continue;
    }
    // "/ alt text" separator or unknown keyword: stop, keeping what we have.
    const unknown = /^\S+\s*/.exec(rest);
    if (!unknown) break;
    if (unknown[0].trim() === "/") break;
    tokens.push({ type: "unsupported", value: unknown[0].trim() });
    rest = rest.slice(unknown[0].length);
  }
  return tokens;
}

function splitArgs(source: string) {
  const args: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (let i = 0; i < source.length; i++) {
    const c = source[i] ?? "";
    if (quote) {
      current += c;
      if (c === "\\") current += source[++i] ?? "";
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === "(") {
      depth++;
      current += c;
    } else if (c === ")") {
      depth--;
      current += c;
    } else if (c === "," && depth === 0) {
      args.push(current.trim());
      current = "";
    } else current += c;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

const unquote = (value: string) => {
  const match = /^"((?:[^"\\]|\\.)*)"$|^'((?:[^'\\]|\\.)*)'$/.exec(
    value.trim(),
  );
  return match ? unescapeCss(match[1] ?? match[2] ?? "") : value.trim();
};

const alpha = (n: number, base: number) => {
  if (n < 1) return String(n);
  let out = "";
  let value = n;
  while (value > 0) {
    value--;
    out = String.fromCharCode(base + (value % 26)) + out;
    value = Math.floor(value / 26);
  }
  return out;
};

const roman = (n: number, upper: boolean) => {
  if (n < 1 || n > 3999) return String(n);
  const table: [number, string][] = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let out = "";
  let value = n;
  for (const [amount, symbol] of table)
    while (value >= amount) {
      out += symbol;
      value -= amount;
    }
  return upper ? out.toUpperCase() : out;
};

/** Formats a counter value in a CSS counter style. */
export function formatCounter(n: number, style: string): string {
  switch (style.trim().toLowerCase()) {
    case "decimal-leading-zero":
      return Math.abs(n) < 10
        ? `${n < 0 ? "-" : ""}0${Math.abs(n)}`
        : String(n);
    case "lower-alpha":
    case "lower-latin":
      return alpha(n, 97);
    case "upper-alpha":
    case "upper-latin":
      return alpha(n, 65);
    case "lower-roman":
      return roman(n, false);
    case "upper-roman":
      return roman(n, true);
    case "lower-greek":
      return n >= 1 && n <= 24
        ? String.fromCodePoint(0x3b1 + n - 1 + (n > 17 ? 1 : 0))
        : String(n);
    case "disc":
      return "•";
    case "circle":
      return "◦";
    case "square":
      return "▪";
    case "none":
      return "";
    default:
      return String(n);
  }
}

export interface ContentContext {
  /** Current values of a counter, outermost first. */
  counter: (name: string) => number[];
  /** Quote pair for the current nesting level. */
  quotes: (level: number) => [string, string];
  /** Nesting level of quotes at this element. */
  level: number;
}

/** Resolves tokens to text. Unsupported tokens are reported through `onUnsupported`. */
export function resolveContent(
  tokens: readonly ContentToken[],
  context: ContentContext,
  onUnsupported: (token: ContentToken) => void = () => {},
): string {
  let out = "";
  let level = context.level;
  for (const token of tokens) {
    switch (token.type) {
      case "string":
        out += token.value;
        break;
      case "counter": {
        const values = context.counter(token.name);
        out += formatCounter(values.at(-1) ?? 0, token.style);
        break;
      }
      case "counters": {
        const values = context.counter(token.name);
        out += (values.length ? values : [0])
          .map((value) => formatCounter(value, token.style))
          .join(token.separator);
        break;
      }
      case "quote": {
        const pair = context.quotes(level);
        if (token.kind === "open") {
          out += pair[0];
          level++;
        } else if (token.kind === "close") {
          level = Math.max(0, level - 1);
          out += context.quotes(level)[1];
        } else if (token.kind === "no-open") level++;
        else level = Math.max(0, level - 1);
        break;
      }
      default:
        onUnsupported(token);
    }
  }
  return out;
}

/** `quotes: "\201c" "\201d" "\2018" "\2019"` to pairs. */
export function parseQuotes(value: string): [string, string][] {
  const strings = Array.from(
    value.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g),
  ).map((match) => unescapeCss(match[1] ?? match[2] ?? ""));
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < strings.length; i += 2)
    pairs.push([strings[i] ?? "", strings[i + 1] ?? ""]);
  return pairs.length
    ? pairs
    : [
        ["“", "”"],
        ["‘", "’"],
      ];
}

/** Parses `counter-reset` / `counter-increment` / `counter-set` computed values. */
export function parseCounterList(value: string, fallback: number) {
  if (!value || value === "none") return [];
  const parts = value.trim().split(/\s+/);
  const result: { name: string; value: number }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i];
    if (!name || /^-?\d+$/.test(name)) continue;
    const next = parts[i + 1];
    if (next && /^-?\d+$/.test(next)) {
      result.push({ name, value: Number(next) });
      i++;
    } else result.push({ name, value: fallback });
  }
  return result;
}

/** The marker text a `list-style-type` produces, including the trailing separator. */
export function markerText(type: string, ordinal: number): string {
  const trimmed = type.trim();
  const custom = /^"((?:[^"\\]|\\.)*)"$/.exec(trimmed);
  if (custom) return unescapeCss(custom[1] ?? "");
  const lower = trimmed.toLowerCase();
  if (lower === "none") return "";
  if (lower === "disc" || lower === "circle" || lower === "square")
    return `${formatCounter(ordinal, lower)} `;
  if (lower === "decimal-leading-zero" || lower === "decimal")
    return `${formatCounter(ordinal, lower)}. `;
  return `${formatCounter(ordinal, lower)}. `;
}
