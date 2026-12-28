import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import { command, verbosity } from "clerc";
import { afterEach, describe, expect, it, vi } from "vitest";

import { updateNotifier } from "../src";

const jsonFetch = (version: string) =>
  vi.fn(async () =>
    Response.json(
      { version },
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    ),
  ) as unknown as typeof globalThis.fetch;

describe("@clerc/plugin-update-notifier", () => {
  const tempDirs: string[] = [];

  async function makeTempDir(prefix = "clerc-update-"): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);

    return dir;
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("checks registry concurrently, caches results, skips CI, and prints banner after execution", async () => {
    const cacheDir = await makeTempDir();
    const mockFetch = jsonFetch("2.1.0");

    let currentTime = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => currentTime);
    const terminal = createMemoryTerminal({ isTTY: true, color: false });

    const app = createTestCli({
      name: "acme-cli",
      version: "2.0.0",
      use: [
        verbosity(),
        updateNotifier({
          cacheDir,
          fetch: mockFetch,
          checkIntervalMs: 60_000,
          postRunGraceMs: 5000,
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
            ╰────────────────────────────────────╯
      "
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

    const preCacheDir = await makeTempDir("clerc-pre-");
    const preTerm = createMemoryTerminal({ isTTY: true, color: false });
    const preCli = createTestCli({
      name: "acme-cli",
      version: "2.1.0-beta.1",
      use: [
        updateNotifier({
          cacheDir: preCacheDir,
          fetch: mockFetch,
          postRunGraceMs: 5000,
        }),
      ],
      commands: [command("run", { run() {} })],
    });
    await preCli.run(["run"], { terminal: preTerm });

    expect(preTerm.stderrText()).toMatchInlineSnapshot(`
      " warn ╭─ Update available: 2.1.0-beta.1 → 2.1.0 ─╮
            │  Run npm i -g acme-cli to update         │
            ╰──────────────────────────────────────────╯
      "
    `);
  });

  it("compares versions strictly per SemVer 2.0.0", async () => {
    const cacheDir = await makeTempDir("clerc-semver-");

    async function hasUpdate(
      current: string,
      latest: string,
    ): Promise<boolean> {
      const terminal = createMemoryTerminal({ isTTY: true, color: false });
      const app = createTestCli({
        name: "semver-cli",
        version: current,
        use: [
          updateNotifier({
            cacheDir,
            checkIntervalMs: 0,
            fetch: jsonFetch(latest),
            postRunGraceMs: 5000,
          }),
        ],
        commands: [command("run", { run() {} })],
      });
      await app.run(["run"], { terminal });

      return terminal.stderrText().includes("Update available");
    }

    // Trailing garbage and invalid syntax rejected
    await expect(hasUpdate("1.0.0-beta", "1.0.0invalid")).resolves.toBeFalsy();
    await expect(hasUpdate("1.0.0", "2.0.0invalid")).resolves.toBeFalsy();
    await expect(hasUpdate("1.0.0", "2.0.0-alpha..1")).resolves.toBeFalsy();
    await expect(hasUpdate("1.0.0", "2.0.0+")).resolves.toBeFalsy();

    // Numeric prerelease has lower precedence than alphanumeric
    await expect(hasUpdate("1.0.0-1a", "1.0.0-2")).resolves.toBeFalsy();
    await expect(hasUpdate("1.0.0-2", "1.0.0-1a")).resolves.toBeTruthy();
    await expect(
      hasUpdate("1.0.0-alpha.1", "1.0.0-alpha.beta"),
    ).resolves.toBeTruthy();

    // ASCII code-point order (not localeCompare)
    await expect(hasUpdate("1.0.0-Beta", "1.0.0-alpha")).resolves.toBeTruthy();
    await expect(hasUpdate("1.0.0-alpha", "1.0.0-Beta")).resolves.toBeFalsy();
    await expect(
      hasUpdate("1.0.0-alpha.1", "1.0.0-alpha-1"),
    ).resolves.toBeTruthy();

    // Numeric comparison & prerelease length precedence
    await expect(
      hasUpdate("1.0.0-beta.2", "1.0.0-beta.11"),
    ).resolves.toBeTruthy();
    await expect(
      hasUpdate("1.0.0-beta.11", "1.0.0-beta.2"),
    ).resolves.toBeFalsy();
    await expect(
      hasUpdate("1.0.0-alpha", "1.0.0-alpha.1"),
    ).resolves.toBeTruthy();
    await expect(
      hasUpdate("1.0.0-alpha.1", "1.0.0-alpha"),
    ).resolves.toBeFalsy();

    // Release vs prerelease & build metadata ignored
    await expect(hasUpdate("1.0.0", "1.0.0-alpha")).resolves.toBeFalsy();
    await expect(
      hasUpdate("1.0.0+build.1", "1.0.0+build.2"),
    ).resolves.toBeFalsy();
    await expect(
      hasUpdate("1.0.0-alpha+001", "1.0.0-alpha.1+002"),
    ).resolves.toBeTruthy();
  });

  it("recovers safely from corrupted and invalid caches", async () => {
    const cacheDir = await makeTempDir("clerc-corrupt-");
    const mockFetch = jsonFetch("2.1.0");
    const now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);

    const app = createTestCli({
      name: "corrupt-cli",
      version: "2.0.0",
      use: [
        updateNotifier({
          cacheDir,
          fetch: mockFetch,
          checkIntervalMs: 60_000,
          postRunGraceMs: 5000,
        }),
      ],
      commands: [command("run", { run() {} })],
    });

    // Seed cache to obtain the exact cache file path
    const initialTerminal = createMemoryTerminal({ isTTY: true, color: false });
    await app.run(["run"], { terminal: initialTerminal });

    const notifierDir = path.join(cacheDir, "clerc-update-notifier");
    const files = await readdir(notifierDir);

    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.json$/);

    const cacheFile = path.join(notifierDir, files[0]);

    const poisonedPayloads = [
      JSON.stringify({ lastCheck: now, latest: 12_345 }),
      '{"lastCheck": 1e999, "latest": "1.0.0"}',
      JSON.stringify({ lastCheck: -1, latest: "1.0.0" }),
      "null",
      "[]",
      "{not-json",
    ];

    let expectedCalls = 1;
    for (const payload of poisonedPayloads) {
      await writeFile(cacheFile, payload, "utf8");
      const terminal = createMemoryTerminal({ isTTY: true, color: false });
      const result = await app.run(["run"], { terminal });

      expectedCalls += 1;

      expect(result.ok).toBeTruthy();
      expect(result.exitCode).toBe(0);
      expect(mockFetch).toHaveBeenCalledTimes(expectedCalls);
      expect(terminal.stderrText()).toContain("2.0.0 → 2.1.0");
    }
  });

  it("aborts in-flight fetch when postRunGraceMs elapses or is <= 0", async () => {
    // Positive postRunGraceMs aborts slow fetch instead of leaving socket ref'd
    const cacheDir1 = await makeTempDir("clerc-abort-");
    let capturedSignal: AbortSignal | undefined;
    let resolveFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      resolveFetchStarted = resolve;
    });

    const slowFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        resolveFetchStarted();

        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        });
      },
    ) as unknown as typeof globalThis.fetch;

    const terminal1 = createMemoryTerminal({ isTTY: true, color: false });
    const app1 = createTestCli({
      name: "slow-cli",
      version: "1.0.0",
      use: [
        updateNotifier({
          cacheDir: cacheDir1,
          fetch: slowFetch,
          timeoutMs: 10_000,
          postRunGraceMs: 25,
        }),
      ],
      commands: [
        command("run", {
          async run() {
            await fetchStarted;
          },
        }),
      ],
    });

    const startedAt = performance.now();
    const res1 = await app1.run(["run"], { terminal: terminal1 });
    const elapsed1 = performance.now() - startedAt;

    expect(res1.ok).toBeTruthy();
    expect(capturedSignal?.aborted).toBeTruthy();
    expect(terminal1.stderrText()).toBe("");
    expect(elapsed1).toBeLessThan(1000);

    // Aborted checks must not poison the cache with an empty lastCheck
    await expect(readdir(cacheDir1)).resolves.toEqual([]);

    // postRunGraceMs <= 0 immediately aborts without waiting
    for (const graceMs of [0, -10]) {
      const cacheDir = await makeTempDir("clerc-zero-grace-");
      let signal: AbortSignal | undefined;
      let notifyStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        notifyStarted = resolve;
      });
      const hangingFetch = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) => {
          signal = init?.signal ?? undefined;
          notifyStarted();

          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          });
        },
      ) as unknown as typeof globalThis.fetch;

      const terminal = createMemoryTerminal({ isTTY: true, color: false });
      const app = createTestCli({
        name: "zero-grace-cli",
        version: "1.0.0",
        use: [
          updateNotifier({
            cacheDir,
            fetch: hangingFetch,
            timeoutMs: 10_000,
            postRunGraceMs: graceMs,
          }),
        ],
        commands: [
          command("run", {
            async run() {
              await started;
            },
          }),
        ],
      });

      const t0 = performance.now();
      const res = await app.run(["run"], { terminal });

      expect(res.ok).toBeTruthy();
      expect(signal?.aborted).toBeTruthy();
      expect(terminal.stderrText()).toBe("");
      expect(performance.now() - t0).toBeLessThan(500);
    }
  });

  it("parses CI and NO_UPDATE_NOTIFIER boolean env vars properly", async () => {
    const falsyEnvs: Readonly<Record<string, string | undefined>>[] = [
      { CI: "false" },
      { CI: "FALSE" },
      { CI: "0" },
      { CI: "" },
      { NO_UPDATE_NOTIFIER: "0" },
      { NO_UPDATE_NOTIFIER: "false" },
      { NO_UPDATE_NOTIFIER: "" },
    ];

    for (const env of falsyEnvs) {
      const cacheDir = await makeTempDir("clerc-env-falsy-");
      const mockFetch = jsonFetch("2.0.0");
      const terminal = createMemoryTerminal({ isTTY: true, color: false, env });
      const app = createTestCli({
        name: "env-cli",
        version: "1.0.0",
        use: [
          updateNotifier({ cacheDir, fetch: mockFetch, postRunGraceMs: 5000 }),
        ],
        commands: [command("run", { run() {} })],
      });
      await app.run(["run"], { terminal });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(terminal.stderrText()).toContain("1.0.0 → 2.0.0");
    }

    const truthyEnvs: Readonly<Record<string, string | undefined>>[] = [
      { CI: "true" },
      { CI: "1" },
      { NO_UPDATE_NOTIFIER: "1" },
      { NO_UPDATE_NOTIFIER: "true" },
    ];

    for (const env of truthyEnvs) {
      const cacheDir = await makeTempDir("clerc-env-truthy-");
      const mockFetch = jsonFetch("2.0.0");
      const terminal = createMemoryTerminal({ isTTY: true, color: false, env });
      const app = createTestCli({
        name: "env-cli",
        version: "1.0.0",
        use: [updateNotifier({ cacheDir, fetch: mockFetch })],
        commands: [command("run", { run() {} })],
      });
      await app.run(["run"], { terminal });

      expect(mockFetch).not.toHaveBeenCalled();
      expect(terminal.stderrText()).toBe("");
    }
  });

  it("skips fetching altogether under --quiet / -q and silent log level", async () => {
    const cacheDir = await makeTempDir("clerc-quiet-");
    const mockFetch = jsonFetch("2.0.0");
    const terminal = createMemoryTerminal({ isTTY: true, color: false });

    const app = createTestCli({
      name: "quiet-cli",
      version: "1.0.0",
      use: [verbosity(), updateNotifier({ cacheDir, fetch: mockFetch })],
      commands: [command("run", { run() {} })],
    });

    await app.run(["run", "-q"], { terminal });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(terminal.stderrText()).toBe("");

    await app.run(["run"], { terminal, logger: { level: "silent" } });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(terminal.stderrText()).toBe("");
  });

  it("skips banner and aborts in-flight fetch on thrown errors or non-zero ctx.exit()", async () => {
    const cacheDir = await makeTempDir("clerc-fail-");
    const mockFetch = jsonFetch("2.0.0");

    const app = createTestCli({
      name: "fail-cli",
      version: "1.0.0",
      use: [
        updateNotifier({
          cacheDir,
          fetch: mockFetch,
          checkIntervalMs: 0,
          postRunGraceMs: 5000,
        }),
      ],
      commands: [
        command("boom", {
          run() {
            throw new Error("command failed");
          },
        }),
        command("exit-one", {
          run(ctx) {
            ctx.exit(1);
          },
        }),
      ],
    });

    const errTerminal = createMemoryTerminal({ isTTY: true, color: false });
    const boomRes = await app.run(["boom"], { terminal: errTerminal });

    expect(boomRes.ok).toBeFalsy();
    expect(boomRes.exitCode).toBe(1);
    expect((boomRes.error as Error).message).toBe("command failed");
    expect(errTerminal.stderrText()).not.toContain("Update available");

    const exitTerminal = createMemoryTerminal({ isTTY: true, color: false });
    const exitRes = await app.run(["exit-one"], { terminal: exitTerminal });

    expect(exitRes.ok).toBeFalsy();
    expect(exitRes.exitCode).toBe(1);
    expect(exitTerminal.stderrText()).toBe("");

    // Also verify in-flight fetch is aborted when command fails asynchronously
    let inFlightSignal: AbortSignal | undefined;
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    const slowFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) => {
        inFlightSignal = init?.signal ?? undefined;
        notifyStarted();

        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      },
    ) as unknown as typeof globalThis.fetch;

    const abortApp = createTestCli({
      name: "fail-abort-cli",
      version: "1.0.0",
      use: [
        updateNotifier({
          cacheDir: await makeTempDir("clerc-fail-abort-"),
          fetch: slowFetch,
          timeoutMs: 10_000,
          postRunGraceMs: 500,
        }),
      ],
      commands: [
        command("fail-later", {
          async run(ctx) {
            await started;
            ctx.exit(2);
          },
        }),
      ],
    });

    const abortTerminal = createMemoryTerminal({ isTTY: true, color: false });
    const abortRes = await abortApp.run(["fail-later"], {
      terminal: abortTerminal,
    });

    expect(abortRes.ok).toBeFalsy();
    expect(abortRes.exitCode).toBe(2);
    expect(inFlightSignal?.aborted).toBeTruthy();
    expect(abortTerminal.stderrText()).toBe("");
  });

  it("isolates cache entries by packageName, distTag, and registryUrl, and resolves env cache dirs", async () => {
    const cacheDir = await makeTempDir("clerc-isolation-");
    const fetchByUrl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/next")) {
        return Response.json({ version: "3.0.0-next.1" });
      }
      if (url.startsWith("https://npm.internal.example")) {
        return Response.json({ version: "4.0.0" });
      }
      if (url.includes("%40a%2Fb")) {
        return Response.json({ version: "2.1.0" });
      }
      if (url.includes("_a_b")) {
        return Response.json({ version: "2.2.0" });
      }

      return Response.json({ version: "2.0.0" });
    }) as unknown as typeof globalThis.fetch;

    async function runWith(opts: {
      packageName: string;
      distTag?: string;
      registryUrl?: string;
    }) {
      const terminal = createMemoryTerminal({ isTTY: true, color: false });
      const app = createTestCli({
        name: "iso-cli",
        version: "1.0.0",
        use: [
          updateNotifier({
            cacheDir,
            fetch: fetchByUrl,
            postRunGraceMs: 5000,
            ...opts,
          }),
        ],
        commands: [command("run", { run() {} })],
      });
      await app.run(["run"], { terminal });

      return terminal.stderrText();
    }

    // Different distTag & registryUrl do not collide
    await expect(
      runWith({ packageName: "iso-cli", distTag: "latest" }),
    ).resolves.toContain("1.0.0 → 2.0.0");
    await expect(
      runWith({ packageName: "iso-cli", distTag: "next" }),
    ).resolves.toContain("1.0.0 → 3.0.0-next.1");
    await expect(
      runWith({
        packageName: "iso-cli",
        registryUrl: "https://npm.internal.example/",
      }),
    ).resolves.toContain("1.0.0 → 4.0.0");

    // @a/b and _a_b do not collide
    await expect(runWith({ packageName: "@a/b" })).resolves.toContain(
      "1.0.0 → 2.1.0",
    );
    await expect(runWith({ packageName: "_a_b" })).resolves.toContain(
      "1.0.0 → 2.2.0",
    );

    const notifierFiles = await readdir(
      path.join(cacheDir, "clerc-update-notifier"),
    );

    expect(notifierFiles).toHaveLength(5);

    // Env-based cache directory resolution: XDG_CACHE_HOME, HOME, USERPROFILE, Windows LOCALAPPDATA
    const xdgDir = await makeTempDir("clerc-xdg-");
    const homeDir = await makeTempDir("clerc-home-");
    const userProfileDir = await makeTempDir("clerc-profile-");
    const localAppDataDir = await makeTempDir("clerc-localappdata-");

    async function runWithEnv(env: Record<string, string | undefined>) {
      const terminal = createMemoryTerminal({ isTTY: true, color: false, env });
      const app = createTestCli({
        name: "env-dir-cli",
        version: "1.0.0",
        use: [
          updateNotifier({ fetch: jsonFetch("2.0.0"), postRunGraceMs: 5000 }),
        ],
        commands: [command("run", { run() {} })],
      });
      await app.run(["run"], { terminal });
    }

    await runWithEnv({ XDG_CACHE_HOME: xdgDir, HOME: homeDir });

    await expect(
      readdir(path.join(xdgDir, "clerc-update-notifier")),
    ).resolves.toHaveLength(1);

    await runWithEnv({ XDG_CACHE_HOME: "", HOME: homeDir });

    await expect(
      readdir(path.join(homeDir, ".cache", "clerc-update-notifier")),
    ).resolves.toHaveLength(1);

    await runWithEnv({ HOME: "", USERPROFILE: userProfileDir });

    await expect(
      readdir(path.join(userProfileDir, ".cache", "clerc-update-notifier")),
    ).resolves.toHaveLength(1);

    const originalPlatform = process.platform;
    Object.defineProperty(process, "platform", {
      value: "win32",
      configurable: true,
    });
    try {
      await runWithEnv({
        XDG_CACHE_HOME: "",
        LOCALAPPDATA: localAppDataDir,
        USERPROFILE: userProfileDir,
      });

      await expect(
        readdir(path.join(localAppDataDir, "clerc-update-notifier")),
      ).resolves.toHaveLength(1);
    } finally {
      Object.defineProperty(process, "platform", {
        value: originalPlatform,
        configurable: true,
      });
    }
  });
});
