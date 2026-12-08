// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputError } from "../../../apps/figma-plugin/src/inputs/html-file";
import type {
  MainMessage,
  UiMessage,
} from "../../../apps/figma-plugin/src/shared/messages";
import { defaultPreferences } from "../../../apps/figma-plugin/src/shared/preferences";
import { App } from "../../../apps/figma-plugin/src/ui/App";
import { ControllerContext } from "../../../apps/figma-plugin/src/ui/context";
import {
  Controller,
  describeError,
  viewportsFor,
} from "../../../apps/figma-plugin/src/ui/controller";
import { activeStep } from "../../../apps/figma-plugin/src/ui/screens/Processing";
import { useStore } from "../../../apps/figma-plugin/src/ui/store";
import type { Transport } from "../../../apps/figma-plugin/src/ui/transport";

function harness() {
  const sent: UiMessage[] = [];
  let deliver: (m: MainMessage) => void = () => undefined;
  const transport: Transport = {
    send: (m) => void sent.push(m),
    subscribe(handler) {
      deliver = handler;
      return () => undefined;
    },
  };
  const controller = new Controller(
    transport,
    async () => new ArrayBuffer(0),
    "/* frame */",
  );
  controller.start();
  return { controller, sent, deliver: (m: MainMessage) => deliver(m) };
}

const initial = useStore.getState();
beforeEach(() =>
  useStore.setState(
    { ...initial, phase: "idle", prefs: defaultPreferences },
    true,
  ),
);
afterEach(cleanup);

describe("controller input handling", () => {
  it("announces readiness and adopts stored preferences", () => {
    const h = harness();
    expect(h.sent[0]).toEqual({ type: "ui.ready" });
    h.deliver({
      type: "main.ready",
      prefs: { ...defaultPreferences, autoLayout: false },
      theme: "dark",
    } as never);
    expect(useStore.getState().prefs.autoLayout).toBe(false);
    expect(useStore.getState().theme).toBe("dark");
  });

  it.each([
    ["notes.txt", "hello", /not supported/i],
    ["empty.html", "", /empty/i],
    ["words.html", "no markup here", /No HTML markup/i],
  ])(
    "rejects %s with an actionable message and sends nothing to Figma",
    async (name, body, message) => {
      const h = harness();
      await h.controller.handleFiles([new File([body], name)]);
      expect(useStore.getState().phase).toBe("idle");
      expect(useStore.getState().inputError?.message).toMatch(message);
      expect(h.sent.map((m) => m.type)).toEqual(["ui.ready"]);
    },
  );

  it("rejects an unsafe ZIP path before anything is imported", async () => {
    const h = harness();
    const bytes = zipSync({
      "index.html": strToU8("<p>x</p>"),
      "../evil.html": strToU8("<p>y</p>"),
    });
    await h.controller.handleFiles([new File([bytes as BlobPart], "site.zip")]);
    expect(useStore.getState().inputError?.message).toMatch(
      /unsafe file path/i,
    );
    expect(h.sent.map((m) => m.type)).toEqual(["ui.ready"]);
  });

  it("asks which page to import for a multi-page ZIP instead of guessing", async () => {
    const h = harness();
    const bytes = zipSync({
      "index.html": strToU8("<p>x</p>"),
      "about.html": strToU8("<p>y</p>"),
    });
    await h.controller.handleFiles([new File([bytes as BlobPart], "site.zip")]);
    const pending = useStore.getState().pending;
    expect(pending?.pages?.map((p) => p.path)).toEqual([
      "about.html",
      "index.html",
    ]);
    expect(pending?.pages?.find((p) => p.selected)?.path).toBe("index.html");
    expect(useStore.getState().phase).toBe("idle");
  });

  it("validates pasted code", async () => {
    const h = harness();
    await h.controller.handleCode("   ");
    expect(useStore.getState().inputError?.message).toMatch(/Paste some HTML/);
    await h.controller.handleCode("plain words");
    expect(useStore.getState().inputError?.message).toMatch(/No HTML tags/);
  });

  it("ignores main-thread messages for other jobs", () => {
    const h = harness();
    h.deliver({
      type: "import.done",
      job: "someone-else-1",
      summary: {},
    } as never);
    h.deliver({
      type: "import.failed",
      job: "someone-else-1",
      message: "nope",
      rolledBack: false,
    } as never);
    h.deliver({
      type: "import.progress",
      job: "someone-else-1",
      stage: "layers",
      done: 1,
      total: 2,
    } as never);
    expect(useStore.getState().phase).toBe("idle");
    expect(useStore.getState().failure).toBeUndefined();
  });
});

describe("helpers", () => {
  it("viewportsFor lists the primary viewport first and dedupes extras", () => {
    expect(
      viewportsFor({
        ...defaultPreferences,
        viewport: "desktop",
        extraViewports: [],
      }).map((v) => v.width),
    ).toEqual([1440]);
    expect(
      viewportsFor({
        ...defaultPreferences,
        viewport: "desktop",
        extraViewports: ["mobile", "desktop", "mobile"],
      }).map((v) => v.width),
    ).toEqual([1440, 390]);
    expect(
      viewportsFor({
        ...defaultPreferences,
        viewport: "custom",
        customWidth: 999,
        customHeight: 700,
      })[0],
    ).toMatchObject({ label: "Custom", width: 999, height: 700 });
  });
  it("describeError keeps user-facing text separate from technical details", () => {
    expect(describeError(new InputError("Bad file", "Try again"))).toEqual({
      message: "Bad file",
      hint: "Try again",
    });
    expect(
      describeError(new Error("Cannot read properties of undefined")),
    ).toMatchObject({
      message: "SnowyShot could not convert this page.",
      detail: expect.stringContaining("Cannot read"),
    });
    expect(
      describeError(new Error("This page is too large. Simplify it.")),
    ).toMatchObject({ message: expect.stringMatching(/too large/) });
    expect(describeError(new DOMException("x", "AbortError")).message).toBe(
      "Cancelled.",
    );
  });
  it("activeStep maps phases to the visible step list", () => {
    expect(activeStep("validating", "")).toBe(0);
    expect(activeStep("rendering", "")).toBe(1);
    expect(activeStep("converting", "Analyzing")).toBe(2);
    expect(activeStep("transferring", "")).toBe(4);
    expect(activeStep("inserting", "fonts")).toBe(5);
    expect(activeStep("inserting", "layers")).toBe(6);
    expect(activeStep("inserting", "finishing")).toBe(7);
  });
});

describe("screens", () => {
  const renderApp = () => {
    const h = harness();
    render(
      <ControllerContext.Provider value={h.controller}>
        <App />
      </ControllerContext.Provider>,
    );
    return h;
  };

  it("shows the home screen with an accessible tablist and a labeled file input", () => {
    renderApp();
    expect(screen.getByText("Drop your HTML file")).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Upload", "HTML code"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tabs[1]!);
    expect(screen.getAllByRole("tab")[1]?.getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("keeps advanced settings collapsed until opened", () => {
    renderApp();
    expect(screen.queryByRole("switch", { name: "Auto layout" })).toBeNull();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Advanced settings" })[1]!,
    );
    expect(screen.getByRole("switch", { name: "Auto layout" })).toBeTruthy();
    for (const feature of [
      "Color styles",
      "Text styles",
      "Variables",
      "Components",
    ])
      expect(
        screen
          .getByRole("switch", { name: feature })
          .getAttribute("aria-checked"),
      ).toBe("false");
  });

  it("shows real progress and a working cancel while importing", () => {
    const h = renderApp();
    const cancel = vi.spyOn(h.controller, "cancel");
    useStore.setState({
      phase: "inserting",
      stage: "layers",
      source: "page.html",
      progress: { done: 30, total: 60 },
    });
    // Re-render happens via the store subscription.
    return Promise.resolve().then(() => {
      const bar = screen.getByRole("progressbar");
      expect(bar.getAttribute("aria-valuenow")).toBe("50");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(cancel).toHaveBeenCalled();
    });
  });

  it("shows an actionable failure with technical details collapsed", () => {
    renderApp();
    useStore.setState({
      phase: "failed",
      failure: {
        message: "SnowyShot could not convert this page.",
        detail: "stack trace here",
        rolledBack: true,
      },
    });
    return Promise.resolve().then(() => {
      expect(
        screen.getByText("SnowyShot could not convert this page."),
      ).toBeTruthy();
      expect(screen.queryByText("stack trace here")).toBeNull();
      expect(
        screen.getByRole("button", { name: /Try again|Retry/i }),
      ).toBeTruthy();
    });
  });
});
