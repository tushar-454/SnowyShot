document.querySelector("#rendered").textContent =
  "Rendered with local JavaScript";
const art = document.querySelector("#art").getContext("2d");
art.fillStyle = "#17415b";
art.fillRect(0, 0, 120, 55);
art.fillStyle = "#8ed6f5";
art.fillRect(20, 9, 48, 32);
const native = document.createElement("div");
native.id = "shadow-example";
native.attachShadow({ mode: "open" }).innerHTML =
  '<p style="color:#234c69">Local shadow content</p>';
document.querySelector(".below").append(native);
const frame = document.createElement("iframe");
frame.title = "Accessible sample frame";
frame.srcdoc =
  "<!doctype html><style>body { font: 16px sans-serif; color: #183149; }</style><main>Local same-origin frame</main>";
document.querySelector(".below").append(frame);
