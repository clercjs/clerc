import { readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const packagesDir = path.join(repoRoot, "packages");

interface TsconfigBase {
  readonly compilerOptions?: {
    readonly paths?: Readonly<Record<string, readonly string[]>>;
  };
}

const tsconfig = JSON.parse(
  readFileSync(path.join(repoRoot, "tsconfig.base.json"), "utf8"),
) as TsconfigBase;
const pathEntries = Object.entries(tsconfig.compilerOptions?.paths ?? {});
// Exact aliases first so subpaths (e.g. `@clerc/ui/prompts`) win over `@clerc/*`
const orderedPathMappings = [
  ...pathEntries.filter(([pattern]) => !pattern.includes("*")),
  ...pathEntries.filter(([pattern]) => pattern.includes("*")),
];

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function matchPathPattern(
  pattern: string,
  specifier: string,
): string | undefined {
  const starIndex = pattern.indexOf("*");
  if (starIndex === -1) {
    return pattern === specifier ? "" : undefined;
  }
  const prefix = pattern.slice(0, starIndex);
  const suffix = pattern.slice(starIndex + 1);
  if (
    specifier.length < prefix.length + suffix.length ||
    !specifier.startsWith(prefix) ||
    !specifier.endsWith(suffix)
  ) {
    return undefined;
  }

  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

function resolveWorkspaceEntry(specifier: string): string | undefined {
  for (const [pattern, targets] of orderedPathMappings) {
    const captured = matchPathPattern(pattern, specifier);
    if (captured === undefined) {
      continue;
    }
    for (const target of targets) {
      const resolved = path.resolve(repoRoot, target.replace("*", captured));
      if (isFile(resolved)) {
        return pathToFileURL(resolved).href;
      }
    }
  }

  return undefined;
}

function resolveTsTarget(basePath: string): string | undefined {
  if (isFile(basePath)) {
    return undefined;
  }
  const match = [
    `${basePath}.ts`,
    `${basePath}.mts`,
    path.join(basePath, "index.ts"),
  ].find(isFile);

  return match ? pathToFileURL(match).href : undefined;
}

function resolveParentDir(parentURL: string | undefined): string | undefined {
  if (!parentURL?.startsWith("file:")) {
    return undefined;
  }
  const parentPath = fileURLToPath(parentURL);
  const rel = path.relative(packagesDir, parentPath);
  const segments = rel.split(path.sep);
  if (
    segments[0] === ".." ||
    path.isAbsolute(rel) ||
    segments.includes("node_modules")
  ) {
    return undefined;
  }

  return path.dirname(parentPath);
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const entryUrl = resolveWorkspaceEntry(specifier);
    if (entryUrl) {
      return { url: entryUrl, shortCircuit: true };
    }

    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      const parentDir = resolveParentDir(context.parentURL);
      if (parentDir) {
        const target = resolveTsTarget(path.resolve(parentDir, specifier));
        if (target) {
          return { url: target, shortCircuit: true };
        }
      }
    }

    return nextResolve(specifier, context);
  },
});
