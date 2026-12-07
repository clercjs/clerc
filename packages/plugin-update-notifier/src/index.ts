import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import type { Middleware } from "clerc";
import { middleware } from "clerc";

export interface UpdateInfo {
  readonly current: string;
  readonly latest: string;
  readonly name: string;
}

export interface UpdateNotifierOptions {
  /**
   * Package name on npm. Defaults to `ctx.model.meta.name`.
   */
  readonly packageName?: string;
  /**
   * Current CLI version. Defaults to `ctx.model.meta.version`.
   */
  readonly version?: string;
  readonly distTag?: string;
  readonly checkIntervalMs?: number;
  readonly registryUrl?: string;
  readonly installCommand?: string;
  /**
   * Maximum milliseconds to wait for the npm registry check.
   *
   * @default 1500
   */
  readonly timeoutMs?: number;
  /**
   * Maximum milliseconds to wait after command execution finishes before
   * skipping the update banner so fast commands are never blocked.
   *
   * @default 250
   */
  readonly postRunGraceMs?: number;
  readonly cacheDir?: string;
  readonly fetch?: typeof globalThis.fetch;
}

interface UpdateCache {
  readonly lastCheck: number;
  readonly latest?: string;
}

const DEFAULT_INTERVAL_MS = 1000 * 60 * 60 * 24;
const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_POST_RUN_GRACE_MS = 250;
const DEFAULT_REGISTRY_URL = "https://registry.npmjs.org";
const SEMVER_RE =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NUMERIC_ID_RE = /^\d+$/;

const isQuiet = (level: string): boolean =>
  level === "error" || level === "silent";

function isTruthyEnv(value: string | undefined): boolean {
  const v = value?.trim().toLowerCase() ?? "";

  return v !== "" && v !== "0" && v !== "false";
}

function comparePrerelease(a: string, b: string): number {
  const aParts = a.split(".");
  const bParts = b.split(".");
  for (let i = 0; i < Math.min(aParts.length, bParts.length); i++) {
    const ap = aParts[i];
    const bp = bParts[i];
    if (ap === bp) {
      continue;
    }
    const aNum = NUMERIC_ID_RE.test(ap);
    const bNum = NUMERIC_ID_RE.test(bp);
    if (aNum && bNum) {
      const diff = Number(ap) - Number(bp);
      if (diff !== 0) {
        return diff;
      }

      continue;
    }

    if (aNum !== bNum) {
      return aNum ? -1 : 1;
    }

    return ap > bp ? 1 : -1;
  }

  return aParts.length - bParts.length;
}

function isNewerVersion(current: string, latest: string): boolean {
  const c = SEMVER_RE.exec(current.trim());
  const l = SEMVER_RE.exec(latest.trim());
  if (!c || !l) {
    return false;
  }
  for (const i of [1, 2, 3] as const) {
    const diff = Number(l[i]) - Number(c[i]);
    if (diff !== 0) {
      return diff > 0;
    }
  }

  return Boolean(c[4] && (!l[4] || comparePrerelease(l[4], c[4]) > 0));
}

function resolveCacheFile(
  pkgName: string,
  distTag: string,
  registry: string,
  env: Readonly<Record<string, string | undefined>>,
  overrideDir?: string,
): string {
  const winCache = process.platform === "win32" ? env.LOCALAPPDATA : undefined;
  const baseDir =
    [overrideDir, env.XDG_CACHE_HOME, winCache].find(Boolean) ??
    join([env.HOME, env.USERPROFILE].find(Boolean) ?? homedir(), ".cache");
  const keyParts =
    registry === DEFAULT_REGISTRY_URL
      ? [pkgName, distTag]
      : [pkgName, distTag, registry];
  const key = encodeURIComponent(keyParts.join("::")).replace(/[^\w.-]/g, "_");

  return join(baseDir, "clerc-update-notifier", `${key}.json`);
}

async function readCache(filePath: string): Promise<UpdateCache | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const { lastCheck, latest } = parsed as Record<string, unknown>;

    return typeof lastCheck === "number" &&
      Number.isFinite(lastCheck) &&
      lastCheck >= 0 &&
      (latest === undefined || typeof latest === "string")
      ? { lastCheck, latest }
      : null;
  } catch {
    return null;
  }
}

async function awaitWithin<T>(
  promise: Promise<T>,
  graceMs: number,
  controller: AbortController,
): Promise<T | undefined> {
  if (!Number.isFinite(graceMs) || graceMs <= 0) {
    controller.abort();

    return undefined;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(undefined);
        }, graceMs);
        timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function updateNotifier(
  options: UpdateNotifierOptions = {},
): Middleware {
  const {
    packageName,
    version,
    distTag = "latest",
    checkIntervalMs = DEFAULT_INTERVAL_MS,
    registryUrl = DEFAULT_REGISTRY_URL,
    installCommand,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    postRunGraceMs = DEFAULT_POST_RUN_GRACE_MS,
    cacheDir,
    fetch: fetchFn = globalThis.fetch,
  } = options;
  const registry = registryUrl.replace(/\/+$/, "");

  async function checkForUpdate(
    pkgName: string,
    current: string,
    env: Readonly<Record<string, string | undefined>>,
    signal: AbortSignal,
  ): Promise<UpdateInfo | undefined> {
    const cacheFile = resolveCacheFile(
      pkgName,
      distTag,
      registry,
      env,
      cacheDir,
    );
    const cache = await readCache(cacheFile);
    if (signal.aborted) {
      return undefined;
    }

    const now = Date.now();
    let latest = cache?.latest;
    if (!cache || now - cache.lastCheck >= checkIntervalMs) {
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        try {
          const url = `${registry}/${encodeURIComponent(pkgName)}/${encodeURIComponent(distTag)}`;
          const res = await fetchFn(url, {
            headers: { accept: "application/json" },
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          });
          if (res.ok) {
            const data = (await res.json()) as { version?: unknown } | null;
            if (typeof data?.version === "string") {
              latest = data.version;
            }
          }
        } catch {
          // Ignore network, timeout, and abort errors
        }
      }
      if (signal.aborted) {
        return undefined;
      }
      try {
        await mkdir(dirname(cacheFile), { recursive: true });
        await writeFile(cacheFile, JSON.stringify({ lastCheck: now, latest }));
      } catch {
        // Ignore cache write errors in read-only environments
      }
    }

    return latest && isNewerVersion(current, latest)
      ? { name: pkgName, current, latest }
      : undefined;
  }

  return middleware(async (ctx, next) => {
    const controller = new AbortController();
    const pkgName = packageName ?? ctx.model.meta.name;
    const current = version ?? ctx.model.meta.version;
    const checkPromise =
      pkgName &&
      current &&
      ctx.terminal.isTTY &&
      !isQuiet(ctx.log.level) &&
      !isTruthyEnv(ctx.terminal.env.CI) &&
      !isTruthyEnv(ctx.terminal.env.NO_UPDATE_NOTIFIER)
        ? checkForUpdate(
            pkgName,
            current,
            ctx.terminal.env,
            controller.signal,
          ).catch(() => undefined)
        : undefined;

    try {
      await next();
    } catch (error) {
      controller.abort();

      throw error;
    }

    if (!checkPromise) {
      return;
    }

    try {
      const info = await awaitWithin(checkPromise, postRunGraceMs, controller);
      if (info && !isQuiet(ctx.log.level)) {
        const updateCmd = installCommand ?? `npm i -g ${info.name}`;
        ctx.log.box.warn(
          `Update available: ${ctx.log.theme.muted(info.current)} → ${ctx.log.theme.success(info.latest)}`,
          `Run ${ctx.log.theme.accent(updateCmd)} to update`,
        );
      }
    } catch {
      // Best-effort: never mask command result or fail CLI
    }
  });
}
