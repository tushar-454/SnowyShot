import { importCapture } from "../../packages/snowy-engine/src/archive";
import { expect, test, archiveFrom, offlineFixture } from "./fixtures";

test("measure conversion of small, medium, large and complex local pages", async ({
  extension,
}) => {
  await extension.setFileAccess();
  const page = await extension.context.newPage();
  for (const fixture of [
    { name: "small", n: 5 },
    { name: "medium", n: 70 },
    { name: "large", n: 300 },
    { name: "complex", n: 35 },
  ]) {
    await page.goto(offlineFixture);
    if (fixture.name !== "complex")
      await page.evaluate((n) => {
        const container = document.querySelector(".cards")!;
        const sample = document.querySelector("#card-alpha")!;
        for (let i = 0; i < n; i++) container.append(sample.cloneNode(true));
      }, fixture.n);
    else
      await page.evaluate((n) => {
        const section = document.querySelector(".actions")!;
        for (let i = 0; i < n; i++) section.append(section.cloneNode(false));
      }, fixture.n);
    await extension.open(page);
    await page
      .getByRole("button", { name: "Capture full page to Figma", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Copied to Figma" }),
    ).toBeVisible({ timeout: 45_000 });
    const capture = await importCapture(await archiveFrom(page));
    console.log(
      JSON.stringify({
        fixture: fixture.name,
        durationMs: capture.scene.durationMs,
        bytes: capture.bytes.length,
        ...capture.scene.counts,
      }),
    );
  }
});
