import type { CliContext } from "clerc";

import type { McpOptions } from "../types";
import { inlineRunner } from "./inline";
import type { Runner } from "./runner";
import { spawnRunner } from "./spawn";

export function createRunner(
  options: McpOptions,
  bin: readonly string[],
  run: CliContext["run"],
  cwd?: string,
): Runner {
  if (typeof options.execute === "function") {
    return options.execute;
  }
  if (options.execute === "inline") {
    return inlineRunner(run, cwd);
  }

  return spawnRunner(bin, options.env, cwd);
}
