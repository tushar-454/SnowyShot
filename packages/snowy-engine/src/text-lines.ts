const collapsibleSpace = /[\t\n\f\r ]/;
const maxMeasuredCharacters = 4096;
const lineTolerance = 0.75;

/** The browser has already shaped and wrapped this run with its actual fonts. */
export function measureTextLines(text: Text) {
  const host = text.parentElement;
  const value = text.data;
  if (!host || value.length > maxMeasuredCharacters) return;
  const css = host.ownerDocument.defaultView?.getComputedStyle(host);
  if (
    !css ||
    css.whiteSpace !== "normal" ||
    css.direction !== "ltr" ||
    css.writingMode !== "horizontal-tb" ||
    css.textTransform !== "none" ||
    css.textAlign === "justify" ||
    css.textAlign === "end" ||
    css.textOverflow !== "clip" ||
    Number.parseFloat(css.textIndent) !== 0 ||
    Number.parseInt(css.getPropertyValue("-webkit-line-clamp"), 10) > 0 ||
    css.hyphens === "auto" ||
    value.includes("\u00ad")
  )
    return;

  const range = host.ownerDocument.createRange();
  range.selectNodeContents(text);
  const tops: number[] = [];
  for (const rect of range.getClientRects()) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const last = tops.at(-1);
    if (last === undefined || rect.top > last + lineTolerance)
      tops.push(rect.top);
    else if (rect.top < last - lineTolerance) return;
  }
  const [first, second] = tops;
  if (first === undefined || second === undefined) return;
  const lineHeight = second - first;
  const declared = Number.parseFloat(css.lineHeight);
  if (
    (Number.isFinite(declared) &&
      Math.abs(lineHeight - declared) > lineTolerance) ||
    tops.some(
      (top, index) =>
        Math.abs(top - first - index * lineHeight) > lineTolerance,
    )
  )
    return;

  const boundaries = [0];
  const segments = new Intl.Segmenter().segment(value);
  for (const { segment, index } of segments) {
    if (collapsibleSpace.test(segment)) continue;
    range.setStart(text, index);
    range.setEnd(text, index + segment.length);
    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const line = Math.round((rect.top - first) / lineHeight);
    const top = tops[line];
    if (top === undefined || Math.abs(top - rect.top) > lineTolerance) return;
    if (line === boundaries.length) boundaries.push(index);
    else if (line !== boundaries.length - 1) return;
  }
  if (boundaries.length !== tops.length) return;

  const lines = boundaries.map((start, index) =>
    value
      .slice(start, boundaries[index + 1])
      .replace(/[\t\n\f\r ]+/g, " ")
      .replace(/^ | $/g, ""),
  );
  if (lines.every(Boolean)) return { lines, lineHeight };
}
