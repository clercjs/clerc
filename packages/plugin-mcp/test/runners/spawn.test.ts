import process from "node:process";

import { describe, expect, it } from "vitest";

import { spawnRunner } from "../../src/runners/spawn";
import { fixture, loader } from "../utils";

const { signal } = new AbortController();

describe("spawnRunner", () => {
  const run = spawnRunner([process.execPath, "--import", loader, fixture], {
    EXTRA: "extra",
  });

  it("captures stdout", async () => {
    await expect(run(["echo", "hello", "world"], signal)).resolves.toEqual({
      stdout: "hello world\n",
      stderr: "",
      exitCode: 0,
      signal: null,
    });
  });

  it("marks the environment", async () => {
    expect((await run(["env"], signal)).stdout).toBe("1 1 extra\n");
  });

  it("captures failures", async () => {
    await expect(run(["fail"], signal)).resolves.toEqual({
      stdout: "partial\n",
      stderr: "\u001B[31mboom\u001B[39m\n",
      exitCode: 3,
      signal: null,
    });
  });

  it("kills the command when aborted", async () => {
    const controller = new AbortController();
    const result = run(["sleep", "10000"], controller.signal);
    controller.abort();

    await expect(result).rejects.toThrow(/abort/i);
  });
});
