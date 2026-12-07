import { cli, command } from "clerc";
import { describe, expect, it } from "vitest";

import { inlineRunner } from "../../src/runners/inline";

const { signal } = new AbortController();

describe("inlineRunner", () => {
  const gate = Promise.withResolvers<void>();
  const active = Promise.withResolvers<void>();
  const app = cli({
    name: "test",
    version: "0.0.0",
    commands: [
      command("sleep <ms>", {
        args: { ms: Number },
        run: async ({ args }) => {
          if (args.ms === 50) {
            active.resolve();
            await gate.promise;
          }
          console.log(`slept ${args.ms}`);
        },
      }),
      command("fail", {
        run: () => {
          throw new Error("boom");
        },
      }),
    ],
  });
  const run = inlineRunner(app.run);

  it("captures the output of concurrent runs separately", async () => {
    const slowRun = run(["sleep", "50"], signal);
    await active.promise;
    const fastRun = run(["sleep", "0"], signal);
    gate.resolve();
    const [slow, fast] = await Promise.all([slowRun, fastRun]);

    expect(slow).toEqual({ stdout: "slept 50\n", stderr: "", exitCode: 0 });
    expect(fast).toEqual({ stdout: "slept 0\n", stderr: "", exitCode: 0 });
  });

  it("reports errors", async () => {
    await expect(run(["fail"], signal)).resolves.toEqual({
      stdout: "",
      stderr: "error boom\n",
      exitCode: 1,
    });
  });

  it("recovers the queue after a rejected run", async () => {
    let calls = 0;
    const flaky = inlineRunner(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error("unexpected");
      }
      console.log("recovered");

      return { ok: true, exitCode: 0 };
    });

    await expect(flaky(["a"], signal)).rejects.toThrow("unexpected");
    await expect(flaky(["b"], signal)).resolves.toEqual({
      stdout: "recovered\n",
      stderr: "",
      exitCode: 0,
    });
  });
});
