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
   * Maximum ms to wait for the npm registry check. @default 1500
   */
  readonly timeoutMs?: number;
  /**
   * Maximum ms to wait after command execution before skipping the banner.
   *
   * @default 250
   */
  readonly postRunGraceMs?: number;
  readonly cacheDir?: string;
  readonly fetch?: typeof globalThis.fetch;
}

const DEFAULT_REGISTRY_URL = "https://registry.npmjs.org";
const SEMVER_RE =
  /^v?(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?:-(?<pre>[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NUMERIC_ID_RE = /^\d+$/;
const FALSY_ENV_RE = /^(?:0|false)?$/i;

function comparePrerelease(a: string, b: string): number {
  const aParts = a.split(".");
  const bParts = b.split(".");
  for (let i = 0; i < Math.min(aParts.length, bParts.length); i++) {
    const [ap, bp] = [aParts[i], bParts[i]];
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

    return aNum === bNum ? (ap > bp ? 1 : -1) : aNum ? -1 : 1;
  }

  return aParts.length - bParts.length;
}

function isNewerVersion(currentRaw: string, latestRaw: string): boolean {
  const c = SEMVER_RE.exec(currentRaw.trim())?.groups;
  const l = SEMVER_RE.exec(latestRaw.trim())?.groups;
  if (!c || !l) {
    return false;
  }
  const coreDiff =
    Number(l.major) - Number(c.major) ||
    Number(l.minor) - Number(c.minor) ||
    Number(l.patch) - Number(c.patch);

  return coreDiff === 0
    ? Boolean(c.pre && (!l.pre || comparePrerelease(l.pre, c.pre) > 0))
    : coreDiff > 0;
}

async function readCache(filePath: string) {
  try {
    const { lastCheck, latest } = JSON.parse(
      await readFile(filePath, "utf8"),
    ) as Record<string, unknown>;
    if (
      typeof lastCheck === "number" &&
      Number.isFinite(lastCheck) &&
      lastCheck >= 0 &&
      (latest === undefined || typeof latest === "string")
    ) {
      return { lastCheck, latest };
    }
  } catch {
    // Missing or malformed cache
  }

  return null;
}

function awaitWithin<T>(
  promise: Promise<T>,
  graceMs: number,
  controller: AbortController,
): Promise<T | undefined> {
  if (!Number.isFinite(graceMs) || graceMs <= 0) {
    controller.abort();

    return Promise.resolve(undefined);
  }
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(undefined);
    }, graceMs).unref();
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function updateNotifier(
  options: UpdateNotifierOptions = {},
): Middleware {
  const {
    distTag = "latest",
    checkIntervalMs = 86_400_000,
    registryUrl = DEFAULT_REGISTRY_URL,
    timeoutMs = 1500,
    postRunGraceMs = 250,
    fetch: fetchFn = globalThis.fetch,
  } = options;
  const registry = registryUrl.replace(/\/+$/, "");

  return middleware(async (ctx, next) => {
    const pkgName = options.packageName ?? ctx.model.meta.name;
    const current = options.version ?? ctx.model.meta.version;
    const { env } = ctx.terminal;
    if (
      !pkgName ||
      !current ||
      !ctx.terminal.isTTY ||
      ctx.terminal.isCI ||
      ctx.log.level === "error" ||
      ctx.log.level === "silent" ||
      !FALSY_ENV_RE.test(env.NO_UPDATE_NOTIFIER?.trim() ?? "")
    ) {
      return next();
    }

    const controller = new AbortController();
    const { signal } = controller;
    const checkPromise = (async (): Promise<UpdateInfo | undefined> => {
      /* eslint-disable ts/prefer-nullish-coalescing -- empty env vars must fall through */
      const baseDir =
        options.cacheDir ||
        env.XDG_CACHE_HOME ||
        (process.platform === "win32" ? env.LOCALAPPDATA : undefined) ||
        join(env.HOME || env.USERPROFILE || homedir(), ".cache");
      /* eslint-enable ts/prefer-nullish-coalescing */
      const rawKey =
        registry === DEFAULT_REGISTRY_URL
          ? `${pkgName}::${distTag}`
          : `${pkgName}::${distTag}::${registry}`;
      const key = encodeURIComponent(rawKey).replace(/[^\w.-]/g, "_");
      const cacheFile = join(baseDir, "clerc-update-notifier", `${key}.json`);

      const cache = await readCache(cacheFile);
      if (signal.aborted) {
        return undefined;
      }

      const now = Date.now();
      let latest = cache?.latest;
      const isStale = !cache || now - cache.lastCheck >= checkIntervalMs;
      if (isStale && Number.isFinite(timeoutMs) && timeoutMs > 0) {
        try {
          const url = `${registry}/${encodeURIComponent(pkgName)}/${encodeURIComponent(distTag)}`;
          const res = await fetchFn(url, {
            headers: { accept: "application/json" },
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          });
          const data = res.ok
            ? ((await res.json()) as { version?: unknown } | null)
            : null;
          if (typeof data?.version === "string") {
            latest = data.version;
          }
        } catch {
          // Ignore network, timeout, and abort errors
        }
      }
      if (signal.aborted) {
        return undefined;
      }
      if (isStale) {
        try {
          await mkdir(dirname(cacheFile), { recursive: true });
          await writeFile(
            cacheFile,
            JSON.stringify({ lastCheck: now, latest }),
          );
        } catch {
          // Ignore cache write errors in read-only environments
        }
      }

      return latest && isNewerVersion(current, latest)
        ? { name: pkgName, current, latest }
        : undefined;
    })();

    try {
      await next();
    } catch (error) {
      controller.abort();

      throw error;
    }

    const info = await awaitWithin(checkPromise, postRunGraceMs, controller);
    if (info) {
      const updateCmd = options.installCommand ?? `npm i -g ${info.name}`;
      ctx.log.box.warn(
        `Update available: ${ctx.log.theme.muted(info.current)} → ${ctx.log.theme.success(info.latest)}`,
        `Run ${ctx.log.theme.accent(updateCmd)} to update`,
      );
    }
  });
}
