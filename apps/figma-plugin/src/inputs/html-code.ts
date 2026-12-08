import { limits, classifyUrl } from "../renderer/policy";

export interface CodeAnalysis {
  ok: boolean;
  /** Blocking problems. */
  errors: string[];
  /** Things the importer will change or cannot include. */
  notes: string[];
  elements: number;
}

/** Inspects pasted markup in an inert document so nothing loads or runs. */
export function analyzeHtmlCode(code: string): CodeAnalysis {
  const errors: string[] = [];
  const notes: string[] = [];
  if (!code.trim())
    return {
      ok: false,
      errors: ["Paste some HTML to import."],
      notes,
      elements: 0,
    };
  if (code.length > limits.htmlBytes) {
    return {
      ok: false,
      errors: ["This HTML is too large to import."],
      notes,
      elements: 0,
    };
  }
  if (!/<[a-z!][^>]*>/i.test(code)) errors.push("No HTML tags were found.");
  const doc = new DOMParser().parseFromString(code, "text/html");
  const elements = doc.body.querySelectorAll("*").length;
  if (
    !doc.body.textContent?.trim() &&
    !doc.body.querySelector("img,svg,canvas,picture,input,button,hr")
  )
    errors.push("The page has no visible content.");
  const scripts = doc.querySelectorAll("script").length;
  if (scripts)
    notes.push(`${scripts} script${scripts === 1 ? "" : "s"} will be ignored.`);
  const remote = new Set<string>();
  for (const el of doc.querySelectorAll("[src],link[href],[poster]")) {
    const value =
      el.getAttribute("src") ??
      el.getAttribute("href") ??
      el.getAttribute("poster") ??
      "";
    if (classifyUrl(value) === "external" && !/^(mailto|tel):/i.test(value))
      remote.add(value);
  }
  for (const style of doc.querySelectorAll("style")) {
    for (const m of (style.textContent ?? "").matchAll(
      /url\(\s*["']?(https?:|\/\/)/gi,
    ))
      remote.add(m[0]);
  }
  if (remote.size)
    notes.push(
      `${remote.size} remote resource${remote.size === 1 ? "" : "s"} will be blocked. Embed images and fonts as data URIs.`,
    );
  if (!/<!doctype/i.test(code))
    notes.push("No doctype: the page renders in quirks mode.");
  return { ok: errors.length === 0, errors, notes, elements };
}
