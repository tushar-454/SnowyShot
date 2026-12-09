import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Toolbar } from "./Toolbar";
import { pageCommand, type Action } from "../lib/messages";
import css from "../ui.css?inline";
import toolbarCss from "./toolbar/toolbar.css?inline";

export function mountToolbar() {
  const scope = globalThis as typeof globalThis & {
    snowyShotMounted?: boolean;
  };
  if (scope.snowyShotMounted) return;
  scope.snowyShotMounted = true;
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
  flushSync(() =>
    root.render(
      <Toolbar
        host={host}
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
  window.addEventListener("pagehide", (event) => {
    handler?.("cancel");
    if (event.persisted) return;
    chrome.runtime.onMessage.removeListener(dispatch);
    root.unmount();
    host.remove();
    scope.snowyShotMounted = false;
  });
}
