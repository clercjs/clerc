import { statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const packagesDir = path.resolve(import.meta.dirname, "../../..");
const packagesUrl = pathToFileURL(packagesDir).href;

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

registerHooks({
  resolve(specifier, context, nextResolve) {
    const entry = workspaceEntries[specifier];
    if (entry) {
      return {
        url: pathToFileURL(path.join(packagesDir, entry)).href,
        shortCircuit: true,
      };
    }

    if (
      context.parentURL?.startsWith(packagesUrl) &&
      !context.parentURL.includes("/node_modules/") &&
      (specifier.startsWith("./") || specifier.startsWith("../"))
    ) {
      const target = resolveTsTarget(
        path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier),
      );
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }

    return nextResolve(specifier, context);
  },
});
