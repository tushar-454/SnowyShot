import { extensionApi } from "../../lib/extension-api";
import { deliverLocalFolder, folderPickerRoute } from "../../lib/local-folder";
import "../../ui.css";

const route = folderPickerRoute.safeParse(
  Object.fromEntries(new URLSearchParams(location.search)),
);
const form = document.querySelector("form")!;
const input = form.querySelector("input")!;
const apply = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const status = document.querySelector("#status")!;

async function closePicker() {
  if (route.success)
    await extensionApi.tabs
      .update(route.data.tabId, { active: true })
      .catch(() => {});
  window.close();
}

document.querySelector("#cancel")!.addEventListener("click", () => {
  void closePicker();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!route.success || !input.files?.length || apply.disabled) return;
  apply.disabled = true;
  status.textContent = "";
  void deliverLocalFolder(route.data, input.files).then(
    closePicker,
    (error: unknown) => {
      status.textContent =
        error instanceof Error ? error.message : String(error);
      apply.disabled = false;
    },
  );
});

if (!route.success) {
  input.disabled = true;
  apply.disabled = true;
  status.textContent =
    "Open the folder picker from an active local page in SnowyShot.";
}
