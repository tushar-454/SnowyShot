import { existsSync } from "node:fs";
if (existsSync(".git/HEAD")) {
  const { default: install } = await import("husky");
  const error = install();
  if (error) throw new Error(error);
}
