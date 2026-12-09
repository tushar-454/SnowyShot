import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Toolbar } from "./Toolbar";
import { pageCommand, type Action } from "../lib/messages";
import css from "../ui.css?inline";
import toolbarCss from "./toolbar/toolbar.css?inline";

type Instance = { destroy: () => void };
type Scope = typeof globalThis & { snowyShot?: Instance };

/**
 * Starts the toolbar in this page, once. The background injects this script
 * on every activation, so a second run only has to leave the live instance
 * alone: the action that follows reaches it through the message listener.
 *
 * The instance owns everything it adds to the page (host element, React root,
 * runtime listener, pagehide listener). `destroy` removes all of it, so closing
 * the toolbar leaves the page as it was and the next activation starts clean.
 */
export function mountToolbar() {
  const scope = globalThis as Scope;
  if (scope.snowyShot) return;
  // A previous extension version may have left an orphaned host behind.
  for (const stale of document.querySelectorAll("[data-snowyshot-host]"))
    stale.remove();

  const host = document.createElement("div");
  host.dataset.snowyshotHost = "";
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;";
  const shadow = host.attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`${css}\n${toolbarCss}`);
  shadow.adoptedStyleSheets = [sheet];
  const mount = document.createElement("div");
  shadow.append(mount);
  document.documentElement.append(host);

  let handler: ((action: Action) => void) | undefined;
  let destroyed = false;
  const dispatch: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (
    message,
    sender,
    respond,
  ) => {
    const parsed = pageCommand.safeParse(message);
    if (!parsed.success || sender.id !== chrome.runtime.id || sender.tab)
      return false;
    handler?.(parsed.data.action);
    respond(true);
    return false;
  };
  const root = createRoot(mount);
  const hide = (event: PageTransitionEvent) => {
    handler?.("cancel");
    if (!event.persisted) destroy();
  };
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    chrome.runtime.onMessage.removeListener(dispatch);
    window.removeEventListener("pagehide", hide);
    // Unmounting runs every effect cleanup: listeners, observers, timers and
    // any running job are released here.
    root.unmount();
    host.remove();
    if (scope.snowyShot === instance) delete scope.snowyShot;
  }
  const instance: Instance = { destroy };
  scope.snowyShot = instance;

  flushSync(() =>
    root.render(
      <Toolbar
        host={host}
        onClosed={destroy}
        listen={(receive) => {
          handler = receive;
          return () => {
            if (handler === receive) handler = undefined;
          };
        }}
      />,
    ),
  );
  chrome.runtime.onMessage.addListener(dispatch);
  window.addEventListener("pagehide", hide);
}
