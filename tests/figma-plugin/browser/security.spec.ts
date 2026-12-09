import {
  done,
  expect,
  readFixture,
  test,
  walk,
  type TreeNode,
} from "./support";

test("hostile HTML makes no network request, runs no script and imports only inert content", async ({
  plugin,
}) => {
  // Any message with a `pwned` flag reaching any frame is recorded.
  await plugin.page.addInitScript(() => {
    addEventListener("message", (event) => {
      const data = event.data as { pwned?: boolean } | null;
      if (data && typeof data === "object" && data.pwned)
        (window as unknown as { __sawPwned: boolean }).__sawPwned = true;
    });
  });
  const html = (await readFixture("malicious.html")).replaceAll(
    "__CANARY__",
    String(plugin.canaryPort),
  );
  await plugin.start();
  await plugin.importFile({
    name: "hostile.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  // Give any stray request time to land.
  await plugin.page.waitForTimeout(1500);

  expect(plugin.canaryHits).toEqual([]);
  expect(plugin.outbound).toEqual([]);
  const uiFrame = await plugin.page
    .locator("#plugin-ui")
    .elementHandle()
    .then((h) => h!.contentFrame());
  expect(
    await uiFrame!.evaluate(
      () => (window as unknown as { __sawPwned?: boolean }).__sawPwned,
    ),
  ).toBeUndefined();
  expect(
    await plugin.page.evaluate(
      () => (window as unknown as { __sawPwned?: boolean }).__sawPwned,
    ),
  ).toBeUndefined();

  const names: string[] = [];
  const text: string[] = [];
  const [root] = ((await plugin.tree()) as TreeNode).children as [TreeNode];
  walk(root, (n) => {
    names.push(n.name);
    if (n.type === "TEXT") text.push(String(n.props.characters ?? ""));
  });
  expect(text.join("\n")).toContain("Visible heading");
  expect(text.map((characters) => characters.replaceAll("\n", " "))).toContain(
    "Paragraph stays",
  );
  expect(JSON.stringify(await plugin.tree())).not.toMatch(
    /127\.0\.0\.1|javascript:|alert\(|file:\/\//,
  );
  // No frames, objects or forms survive as layer names.
  expect(names.join("|")).not.toMatch(/iframe|object|embed/i);
});

test("remote resources are reported as blocked rather than fetched", async ({
  plugin,
}) => {
  const html = (await readFixture("malicious.html")).replaceAll(
    "__CANARY__",
    String(plugin.canaryPort),
  );
  await plugin.start();
  await plugin.importFile({
    name: "hostile.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(done(plugin.ui)).toBeVisible({ timeout: 45_000 });
  await plugin.ui
    .getByRole("button", { name: "View conversion report" })
    .click();
  const report = await plugin.ui.locator("main").innerText();
  expect(report).toMatch(/remote (image|stylesheet)s? .*blocked/i);
  expect(report).toMatch(/scripts and inline event handlers were removed/i);
});

test("messages with an unknown job id or an invalid shape are ignored by the UI", async ({
  plugin,
}) => {
  await plugin.start();
  await plugin.page.evaluate(() => {
    const frame = window.host.uiFrame();
    const send = (message: unknown) =>
      frame.contentWindow?.postMessage({ pluginMessage: message }, "*");
    send({ type: "import.done", job: "forged", summary: {} });
    send({ type: "import.failed", job: "forged", message: "forged failure" });
    send({ type: "nonsense", payload: { huge: "x".repeat(1000) } });
    send(null);
    send("string");
  });
  await plugin.page.waitForTimeout(300);
  await expect(plugin.ui.getByText("Drop your HTML file")).toBeVisible();
  await expect(plugin.ui.getByText("forged failure")).toHaveCount(0);
});

test("the main thread rejects malformed and forged UI messages without touching the document", async ({
  plugin,
}) => {
  await plugin.start();
  const before = JSON.stringify(await plugin.tree());
  await plugin.page.evaluate(() => {
    const onmessage = (
      window as unknown as {
        figma: { ui: { onmessage?: (m: unknown) => void } };
      }
    ).figma.ui.onmessage;
    for (const message of [
      { type: "import.nodes", job: "none", nodes: [{ type: "FRAME" }] },
      { type: "import.commit", job: "none" },
      { type: "import.begin", job: "x", options: { bad: true } },
      {
        type: "import.asset",
        job: "none",
        id: 0,
        mime: "text/html",
        bytes: new Uint8Array(4),
      },
      { type: "__proto__", constructor: { prototype: {} } },
      null,
      42,
    ])
      onmessage?.(message);
  });
  await plugin.page.waitForTimeout(300);
  expect(JSON.stringify(await plugin.tree())).toBe(before);
});

test("an archive with an unsafe path is rejected before any import", async ({
  plugin,
}) => {
  const { makeZip } = await import("./support");
  await plugin.start();
  await plugin.importFile({
    name: "evil.zip",
    mimeType: "application/zip",
    buffer: makeZip({
      "index.html": "<h1>ok</h1>",
      "../outside.html": "<h1>escape</h1>",
    }),
  });
  await expect(plugin.ui.getByText(/unsafe file path/i)).toBeVisible({
    timeout: 20_000,
  });
  expect((await plugin.tree()).children ?? []).toHaveLength(0);
});

test("the render frame sandbox and CSP contain a script even if sanitizing were bypassed", async ({
  plugin,
}) => {
  const { csp } =
    await import("../../../apps/figma-plugin/src/renderer/sanitizer");
  await plugin.start();
  const nonce = "n0nce123";
  const canary = `http://127.0.0.1:${plugin.canaryPort}`;
  const seen = await plugin.page.evaluate(
    ({ policy, nonce, canary }) =>
      new Promise<string[]>((resolve) => {
        const messages: string[] = [];
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", "allow-scripts");
        window.addEventListener("message", (event) => {
          if (event.source === frame.contentWindow)
            messages.push(JSON.stringify(event.data));
        });
        frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">
          <img src="${canary}/img"><link rel="stylesheet" href="${canary}/css"><body onload="parent.postMessage('handler','*')">
          <script>parent.postMessage('unnonced','*');fetch('${canary}/fetch')</script>
          <script nonce="${nonce}">
            let origin = 'blocked';
            try { void parent.document.title; origin = 'same-origin'; } catch {}
            let storage = 'blocked';
            try { void localStorage.length; storage = 'open'; } catch {}
            let escaped = 'blocked';
            try { void top.document.title; escaped = 'top-access'; } catch {}
            fetch('${canary}/nonced-fetch').catch(() => {});
            parent.postMessage(JSON.stringify({ origin, storage, escaped }), '*');
          </script>`;
        document.body.append(frame);
        setTimeout(() => resolve(messages), 2500);
      }),
    { policy: csp(nonce), nonce, canary },
  );
  expect(seen.join("|")).not.toMatch(/unnonced|handler/);
  expect(seen).toContain(
    JSON.stringify(
      JSON.stringify({
        origin: "blocked",
        storage: "blocked",
        escaped: "blocked",
      }),
    ),
  );
  expect(plugin.canaryHits).toEqual([]);
});
