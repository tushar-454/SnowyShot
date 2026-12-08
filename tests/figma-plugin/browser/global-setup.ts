import { execFileSync } from "node:child_process";

/** Builds the real plugin and the browser harness so tests run what ships. */
export default function setup() {
  if (process.env.SNOWY_SKIP_BUILD === "1") return;
  const run = (args: string[], cwd: string) =>
    execFileSync("pnpm", args, { cwd, stdio: "inherit" });
  run(["build"], "apps/figma-plugin");
  run(
    [
      "exec",
      "vite",
      "build",
      "--config",
      "../../tests/figma-plugin/harness/vite.config.ts",
    ],
    "apps/figma-plugin",
  );
}
