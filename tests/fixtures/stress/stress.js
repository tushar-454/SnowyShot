// Deterministic setup for the stress page. No network, no timers that change the DOM later.
(() => {
  // Canvas drawing (two backing sizes).
  for (const id of ["md-canvas", "md-canvas-hidpi"]) {
    const canvas = document.getElementById(id);
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#38bdf8");
    g.addColorStop(1, "#c026d3");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, h / 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.font = `${Math.round(h / 8)}px sans-serif`;
    ctx.fillText("canvas", 8, h - 8);
  }

  // Open shadow DOM component (with slot) and a closed shadow host.
  class StressCard extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `
        <style>
          :host { display: block; width: 200px; }
          .card { padding: 12px; border: 1px solid #6366f1; border-radius: 10px; background: #eef2ff; font: 14px/1.4 sans-serif; }
          h4 { margin: 0 0 6px; color: #3730a3; }
          .tag { display: inline-block; padding: 1px 8px; background: #4f46e5; color: #fff; border-radius: 999px; font-size: 11px; }
          ::slotted(em) { color: #be185d; }
        </style>
        <div class="card">
          <h4>${this.dataset.title}</h4>
          <span class="tag">shadow tag</span>
          <p>Shadow paragraph text</p>
          <slot><em>default slot</em></slot>
        </div>`;
    }
  }
  customElements.define("stress-card", StressCard);
  // slotted light DOM child
  const open = document.getElementById("shadow-open");
  const em = document.createElement("em");
  em.textContent = "Slotted light DOM";
  open.append(em);

  const closed = document.getElementById("shadow-closed-host");
  const closedRoot = closed.attachShadow({ mode: "closed" });
  closedRoot.innerHTML =
    '<p style="margin:8px;font:14px sans-serif">Closed shadow text</p>';

  // Deep nesting (80 levels) and a wide list (900 items).
  const host = document.getElementById("deep-host");
  let cursor = host;
  for (let i = 0; i < 80; i++) {
    const el = document.createElement("div");
    el.className = "lvl";
    cursor.append(el);
    cursor = el;
  }
  const leaf = document.createElement("span");
  leaf.id = "deep-leaf";
  leaf.textContent = "Deep leaf text";
  cursor.append(leaf);
  const list = document.getElementById("wide-list");
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < 900; i++) {
    const li = document.createElement("li");
    li.textContent = `n${i}`;
    fragment.append(li);
  }
  list.append(fragment);

  // Scroll the scroll container so partially visible content is clipped.
  document.getElementById("ov-scroll").scrollTop = 30;
  document.getElementById("sticky-wrap").scrollTop = 0;

  // Lazy image via data-src (swapped by "script" only when asked).
  const datasrc = document.getElementById("im-datasrc");
  datasrc.dataset.lazyBound = "1";
  document.documentElement.dataset.stressReady = "1";
})();

// A cross-origin frame only when the test supplies another origin: ?cross=http://localhost:PORT
{
  const cross = new URLSearchParams(location.search).get("cross");
  const frame = document.getElementById("frame-cross");
  if (frame && cross) frame.src = `${cross}/stress/frame.html`;
}
