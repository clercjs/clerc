import { spawn } from "node:child_process";
import process from "node:process";

import type { Runner } from "./runner";

export const spawnRunner =
  (
    [file, ...args]: readonly string[],
    env: Readonly<Record<string, string>> = {},
    cwd?: string,
  ): Runner =>
  async (argv, signal) =>
    new Promise((resolve, reject) => {
      const child = spawn(file, [...args, ...argv], {
        ...(cwd === undefined ? {} : { cwd }),
        env: {
          ...process.env,
          NO_COLOR: "1",
          FORCE_COLOR: "0",
          CLERC_MCP: "1",
          ...env,
        },
        signal,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.once("error", reject);
      child.once("close", (exitCode, exitSignal) =>
        resolve({ stdout, stderr, exitCode, signal: exitSignal }),
      );
    });
