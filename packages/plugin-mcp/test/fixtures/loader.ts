import { statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const packagesDir = path.resolve(import.meta.dirname, "../../..");

const workspaceEntries: Readonly<Record<string, string>> = {
  "clerc": "clerc/src/index.ts",
  "clerc/prompts": "clerc/src/prompts.ts",
  "@clerc/logger": "logger/src/index.ts",
  "@clerc/logger/prompts": "logger/src/prompts.ts",
  "@clerc/theme": "theme/src/index.ts",
  "@clerc/plugin-mcp": "plugin-mcp/src/index.ts",
};

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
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
    const entry = workspaceEntries[specifier];
    if (entry) {
      return {
        url: pathToFileURL(path.join(packagesDir, entry)).href,
        shortCircuit: true,
      };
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
