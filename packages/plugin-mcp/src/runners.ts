import { spawn } from "node:child_process";

import type { CliContext } from "clerc";
import { createTerminal } from "clerc";

import type { McpOptions } from "./types";

export interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly signal?: NodeJS.Signals | null;
}

export type Runner = (
  argv: string[],
  signal: AbortSignal,
) => Promise<RunResult>;

async function captureStdio(run: () => Promise<number>): Promise<RunResult> {
  const output = { stdout: "", stderr: "" };
  const restores = (["stdout", "stderr"] as const).map((name) => {
    const stream = process[name];
    const write = stream.write.bind(stream);
    stream.write = (chunk: string | Uint8Array, ...rest: unknown[]) => {
      output[name] +=
        typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
      const callback = rest.at(-1);
      if (typeof callback === "function") {
        queueMicrotask(callback as () => void);
      }

      return true;
    };

    return () => {
      stream.write = write;
    };
  });

  try {
    const exitCode = await run();

    return { ...output, exitCode };
  } finally {
    for (const restore of restores) {
      restore();
    }
  }
}

export function inlineRunner(run: CliContext["run"], cwd?: string): Runner {
  let queue = Promise.resolve<unknown>(undefined);

  return async (argv) => {
    const result = queue.then(async () =>
      captureStdio(
        async () =>
          (
            await run(argv, {
              terminal: createTerminal({
                color: false,
                ...(cwd === undefined ? {} : { cwd: () => cwd }),
              }),
            })
          ).exitCode,
      ),
    );
    queue = result.catch(() => {});

    return result;
  };
}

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
