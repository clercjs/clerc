import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import { command } from "clerc";
import { afterEach, describe, expect, it, vi } from "vitest";

import { updateNotifier } from "../src";

describe("@clerc/plugin-update-notifier", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("checks registry concurrently, caches results, skips CI, and prints banner after execution", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "clerc-update-"));
    tempDirs.push(cacheDir);

    const mockFetch = vi.fn(async () =>
      Response.json(
        { version: "2.1.0" },
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    ) as unknown as typeof globalThis.fetch;

    let currentTime = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => currentTime);
    const terminal = createMemoryTerminal({ isTTY: true, color: false });

    const app = createTestCli({
      name: "acme-cli",
      version: "2.0.0",
      use: [
        updateNotifier({
          cacheDir,
          fetch: mockFetch,
          checkIntervalMs: 60_000,
        }),
      ],
      commands: [command("run", { run() {} })],
    });

    await app.run(["run"], { terminal });

    const firstBanner = terminal.stderrText();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(firstBanner).toMatchInlineSnapshot(`
      " warn ╭─ Update available: 2.0.0 → 2.1.0 ──╮
            │  Run npm i -g acme-cli to update   │
            ╰────────────────────────────────────╯"
    `);

    terminal.clear();
    currentTime += 10_000;
    await app.run(["run"], { terminal });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(terminal.stderrText()).toBe(firstBanner);

    terminal.clear();
    await app.run(["run", "-q"], { terminal });

    expect(terminal.stderrText()).toBe("");

    const ciTerminal = createMemoryTerminal({
      isTTY: true,
      env: { CI: "true" },
    });
    currentTime += 120_000;
    await app.run(["run"], { terminal: ciTerminal });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(ciTerminal.stderrText()).toBe("");

    const preCacheDir = await mkdtemp(path.join(os.tmpdir(), "clerc-pre-"));
    tempDirs.push(preCacheDir);
    const preTerm = createMemoryTerminal({ isTTY: true, color: false });
    const preCli = createTestCli({
      name: "acme-cli",
      version: "2.1.0-beta.1",
      use: [
        updateNotifier({
          cacheDir: preCacheDir,
          fetch: mockFetch,
        }),
      ],
      commands: [command("run", { run() {} })],
    });
    await preCli.run(["run"], { terminal: preTerm });

    expect(preTerm.stderrText()).toMatchInlineSnapshot(`
      " warn ╭─ Update available: 2.1.0-beta.1 → 2.1.0 ─╮
            │  Run npm i -g acme-cli to update         │
            ╰──────────────────────────────────────────╯"
    `);
  });
});
