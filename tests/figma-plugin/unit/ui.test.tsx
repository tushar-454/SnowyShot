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
import {
  overallPercent,
  stepDetail,
  stepRank,
  type Step,
} from "../../../apps/figma-plugin/src/ui/progress";
import { sampleBundle } from "../helpers";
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
    expect(h.sent[0]).toEqual({ type: "ui.ready", build: "dev" });
    h.deliver({
      type: "main.ready",
      prefs: { ...defaultPreferences, autoLayout: false },
      theme: "dark",
    } as never);
    expect(useStore.getState().prefs.autoLayout).toBe(false);
    expect(useStore.getState().theme).toBe("dark");
  });

  it("refuses to import when the main thread is a different build", async () => {
    const h = harness();
    h.deliver({
      type: "main.ready",
      prefs: defaultPreferences,
      build: "0.0.0-older",
    } as never);
    expect(useStore.getState().stale).toBe(true);
    await h.controller.handleCode("<p>hello</p>");
    expect(useStore.getState().inputError?.message).toMatch(/out of date/i);
    expect(h.sent.filter((m) => m.type === "import.begin")).toEqual([]);
  });

  it("accepts a main thread from the same build", () => {
    const h = harness();
    h.deliver({
      type: "main.ready",
      prefs: defaultPreferences,
      build: "dev",
    } as never);
    expect(useStore.getState().stale).toBe(false);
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
});

describe("progress model", () => {
  const steps = Object.keys(stepRank) as Step[];
  it("never reports 100% for any step, however complete its counts are", () => {
    for (const step of steps) {
      const value = overallPercent(step, { done: 10, total: 10 });
      if (value !== undefined) expect(value).toBeLessThanOrEqual(99);
    }
  });
  it("only increases as steps advance", () => {
    const order = steps
      .filter((s) => s !== "cancelling")
      .sort((a, b) => stepRank[a] - stepRank[b]);
    let last = -1;
    for (const step of order) {
      const start = overallPercent(step, { done: 0, total: 10 }) ?? last;
      const end = overallPercent(step, { done: 10, total: 10 }) ?? last;
      expect(start).toBeGreaterThanOrEqual(last);
      expect(end).toBeGreaterThanOrEqual(start);
      last = end;
    }
  });
  it("is indeterminate where nothing is measured yet", () => {
    expect(overallPercent("fonts")).toBeUndefined();
    expect(overallPercent("layers", { done: 0, total: 0 })).toBeUndefined();
    expect(overallPercent("cancelling", { done: 1, total: 2 })).toBeUndefined();
  });
  it("describes real counts", () => {
    expect(stepDetail("fonts", { done: 6, total: 8 })).toBe(
      "6 of 8 fonts ready",
    );
    expect(stepDetail("layers", { done: 124, total: 380 })).toBe(
      "124 of 380 layers",
    );
    expect(stepDetail("fonts", { done: 0, total: 0 })).toBeUndefined();
  });
});

describe("import lifecycle in the UI", () => {
  const job = "job-aaaa1111";
  const active = (h: ReturnType<typeof harness>) => {
    (h.controller as unknown as { job: string }).job = job;
    useStore.setState({ phase: "inserting", source: "page.html" });
  };

  it("does not carry the transfer's full bar into the Figma steps", async () => {
    const h = harness();
    const transfer = (
      h.controller as unknown as {
        transfer(b: unknown, s: string, p: unknown): Promise<void>;
      }
    ).transfer.bind(h.controller);
    await transfer(sampleBundle(), "page.html", defaultPreferences);
    const state = useStore.getState();
    expect(state.phase).toBe("inserting");
    expect(state.step).toBe("starting");
    expect(state.progress).toBeUndefined();
    expect(state.overall ?? 0).toBeLessThan(99);
    expect(h.sent.at(-1)?.type).toBe("import.commit");
  });

  it("ignores stale and out-of-order progress", () => {
    const h = harness();
    active(h);
    const progress = (stage: string, done: number, total: number) =>
      h.deliver({ type: "import.progress", job, stage, done, total } as never);
    progress("layers", 50, 100);
    progress("fonts", 3, 3); // earlier step arriving late
    expect(useStore.getState().step).toBe("layers");
    progress("layers", 20, 100); // older count of the same step
    expect(useStore.getState().progress).toEqual({ done: 50, total: 100 });
    progress("layers", 60, 100);
    expect(useStore.getState().progress).toEqual({ done: 60, total: 100 });
  });

  it("keeps overall progress from ever moving backwards", () => {
    const h = harness();
    active(h);
    const overall = () => useStore.getState().overall ?? 0;
    h.deliver({
      type: "import.progress",
      job,
      stage: "layers",
      done: 90,
      total: 100,
    } as never);
    const high = overall();
    h.deliver({
      type: "import.progress",
      job,
      stage: "styles",
      done: 0,
      total: 1,
    } as never);
    expect(overall()).toBeGreaterThanOrEqual(high);
    expect(overall()).toBeLessThan(100);
  });

  it("reaches 100% only when the job completes, with a diagnostics record", () => {
    const h = harness();
    active(h);
    h.deliver({
      type: "import.progress",
      job,
      stage: "finishing",
      done: 0,
      total: 1,
    } as never);
    expect(useStore.getState().overall).toBeLessThan(100);
    h.deliver({
      type: "import.done",
      job,
      summary: {
        frames: 1,
        layers: 3,
        texts: 1,
        images: 0,
        vectors: 0,
        rootIds: ["1:1"],
        page: "Page 1",
        focused: true,
        warnings: [],
        substitutions: [],
        styles: { colors: 0, text: 0, variables: 0, components: 0 },
      },
    } as never);
    const state = useStore.getState();
    expect(state.phase).toBe("completed");
    expect(state.overall).toBe(100);
    expect(state.diagnostics?.result).toBe("completed");
    // A second terminal message for the same job changes nothing.
    h.deliver({
      type: "import.failed",
      job,
      message: "late",
      rolledBack: false,
    });
    expect(useStore.getState().phase).toBe("completed");
  });

  it("records the failing step and never shows a successful 100%", () => {
    const h = harness();
    active(h);
    h.deliver({
      type: "import.progress",
      job,
      stage: "fonts",
      done: 2,
      total: 8,
    } as never);
    h.deliver({
      type: "import.failed",
      job,
      message: "Figma stopped responding while loading fonts.",
      rolledBack: true,
    });
    const state = useStore.getState();
    expect(state.phase).toBe("failed");
    expect(state.failure?.step).toBe("fonts");
    expect(state.overall).toBeUndefined();
    expect(state.diagnostics?.failedStep).toBe("fonts");
  });

  describe("cancel", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("stops waiting when the main thread never answers, and ignores its late events", () => {
      const h = harness();
      active(h);
      h.controller.cancel();
      expect(h.sent.at(-1)).toEqual({ type: "import.cancel", job });
      expect(useStore.getState().step).toBe("cancelling");
      vi.advanceTimersByTime(4_100);
      expect(useStore.getState().phase).toBe("cancelled");
      h.deliver({
        type: "import.done",
        job,
        summary: {} as never,
      } as never);
      expect(useStore.getState().phase).toBe("cancelled");
    });

    it("does not wait out the grace period when main answers", () => {
      const h = harness();
      active(h);
      h.controller.cancel();
      h.deliver({ type: "import.cancelled", job, rolledBack: true });
      expect(useStore.getState().phase).toBe("cancelled");
      vi.advanceTimersByTime(10_000);
      expect(useStore.getState().phase).toBe("cancelled");
    });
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
      step: "fonts",
      source: "page.html",
      progress: { done: 6, total: 8 },
      overall: 70,
      startedAt: performance.now(),
      lastMainAt: performance.now(),
    });
    // Re-render happens via the store subscription.
    return Promise.resolve().then(() => {
      const bar = screen.getByRole("progressbar");
      expect(bar.getAttribute("aria-valuenow")).toBe("70");
      expect(screen.getAllByText("Loading Figma fonts").length).toBeGreaterThan(
        0,
      );
      expect(screen.getByText(/6 of 8 fonts ready/)).toBeTruthy();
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
