import { Buffer } from "node:buffer";
import process from "node:process";

import type { CliContext } from "clerc";
import { createTerminal } from "clerc";

import type { RunResult, Runner } from "./runner";

async function capture(run: () => Promise<number>): Promise<RunResult> {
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
      capture(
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
