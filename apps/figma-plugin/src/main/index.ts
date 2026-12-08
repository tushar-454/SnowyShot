import {
  mainMessageSchema,
  uiMessageSchema,
  type MainMessage,
  type UiMessage,
} from "../shared/messages";
import { ImportSession } from "./import-job";
import { loadStoredPreferences, saveStoredPreferences } from "./preferences";
import { FontManager } from "../importer/font-manager";
import { buildId } from "../shared/build";

/**
 * Plugin main thread. It owns the Figma document. It never sees HTML: it only
 * accepts messages validated against `uiMessageSchema`, from the plugin UI.
 */

const size = { width: 420, height: 560 };

figma.showUI(__html__, {
  width: size.width,
  height: size.height,
  themeColors: true,
  title: "SnowyShot",
});

function send(message: MainMessage) {
  // Outbound messages are validated too, so a bug cannot leak malformed data.
  const parsed = mainMessageSchema.safeParse(message);
  if (parsed.success) {
    figma.ui.postMessage(parsed.data);
    return;
  }
  console.error("Invalid outbound message", message.type);
  // A job must always end with a terminal message, or the UI waits forever.
  if (message.type === "import.done") {
    const { summary } = message;
    const lean = mainMessageSchema.safeParse({
      ...message,
      summary: {
        ...summary,
        warnings: ["The detailed import report could not be delivered."],
        substitutions: [],
        stats: undefined,
      },
    });
    if (lean.success) {
      figma.ui.postMessage(lean.data);
      return;
    }
  }
  if (
    message.type === "import.done" ||
    message.type === "import.failed" ||
    message.type === "import.cancelled"
  )
    figma.ui.postMessage({
      type: "import.failed",
      job: message.job,
      message: "SnowyShot could not report the result of this import.",
      detail: "An internal message did not pass validation.",
      rolledBack: false,
    } satisfies MainMessage);
}

const session = new ImportSession(figma, send);

async function handle(message: UiMessage) {
  switch (message.type) {
    case "ui.ready": {
      send({
        type: "main.ready",
        prefs: await loadStoredPreferences(figma.clientStorage),
        build: buildId,
      });
      return;
    }
    case "prefs.save":
      await saveStoredPreferences(figma.clientStorage, message.prefs);
      return;
    case "fonts.list": {
      const manager = new FontManager(figma);
      await manager.init();
      send({ type: "fonts.list", families: manager.families() });
      return;
    }
    case "import.begin":
      session.begin(message);
      return;
    case "import.nodes":
      session.nodes(message);
      return;
    case "import.asset":
      session.asset(message);
      return;
    case "import.commit":
      await session.commit(message.job);
      if (session.closeWhenDone) figma.closePlugin();
      return;
    case "import.cancel":
      session.cancel(message.job);
      return;
    case "import.select": {
      const nodes: SceneNode[] = [];
      for (const id of message.ids) {
        const node = await figma.getNodeByIdAsync(id);
        if (
          node &&
          node.type !== "DOCUMENT" &&
          node.type !== "PAGE" &&
          !node.removed
        )
          nodes.push(node as SceneNode);
      }
      if (nodes.length) {
        const page = figma.currentPage;
        const here = nodes.filter((node) => {
          let cursor: BaseNode | null = node;
          while (cursor && cursor.type !== "PAGE") cursor = cursor.parent;
          return cursor === page;
        });
        if (here.length) {
          page.selection = here;
          figma.viewport.scrollAndZoomIntoView(here);
        } else {
          figma.notify("The imported design is on another page.");
        }
      }
      return;
    }
    case "notify":
      figma.notify(message.message, { timeout: 3000 });
      return;
    case "resize":
      figma.ui.resize(
        Math.min(900, Math.max(360, message.width)),
        Math.min(900, Math.max(420, message.height)),
      );
      return;
  }
}

figma.ui.onmessage = (raw: unknown) => {
  const parsed = uiMessageSchema.safeParse(raw);
  if (!parsed.success) {
    // Anything that is not a well-formed SnowyShot message is ignored.
    return;
  }
  handle(parsed.data).catch((error: unknown) => {
    console.error("SnowyShot message failed", parsed.data.type, error);
  });
};

figma.on("close", () => session.dispose());
