import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import type { CliModel } from "clerc";

import type { SupportedShell } from "./shells";
import { renderCompletionScript } from "./shells";

export interface ResolveInstallPlanOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface CompletionInstallPlan {
  readonly shell: SupportedShell;
  readonly scriptPath: string;
  readonly rcPath?: string;
  readonly rcBlock?: string;
  readonly markerStart: string;
  readonly markerEnd: string;
  readonly reloadHint: string;
}

export interface InstallCompletionsOptions extends ResolveInstallPlanOptions {
  readonly shell: SupportedShell;
  readonly model: CliModel;
  readonly executable?: string;
}

export interface InstallCompletionsResult {
  readonly shell: SupportedShell;
  readonly scriptPath: string;
  readonly rcPath?: string;
  readonly rcUpdated: boolean;
  readonly reloadHint: string;
}

export interface UninstallCompletionsOptions extends ResolveInstallPlanOptions {
  readonly shell: SupportedShell;
  readonly name: string;
}

export interface UninstallCompletionsResult {
  readonly shell: SupportedShell;
  readonly scriptPath: string;
  readonly rcPath?: string;
  readonly scriptRemoved: boolean;
  readonly rcUpdated: boolean;
}

const shDoubleQuote = (value: string): string =>
  `"${value.replace(/[\\"$`]/g, "\\$&")}"`;

const psSingleQuote = (value: string): string =>
  `'${value.replace(/'/g, "''")}'`;

const envOr = (value: string | undefined, fallback: string): string =>
  value && value.length > 0 ? value : fallback;

const shellBasename = (
  env: Readonly<Record<string, string | undefined>>,
): string | undefined =>
  env.SHELL?.trim()
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/\.exe$/i, "")
    .toLowerCase();

function isWindowsPowerShell(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  const base = shellBasename(env);
  if (base === "powershell") {
    return true;
  }
  if (base === "pwsh" || !env.PSModulePath) {
    return false;
  }

  return (
    /(?:^|[;\\/])WindowsPowerShell(?:[;\\/]|$)/i.test(env.PSModulePath) &&
    !/(?:^|[;\\/])PowerShell(?:[;\\/]|$)/i.test(env.PSModulePath)
  );
}

export function detectShell(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SupportedShell | undefined {
  const base = shellBasename(env);

  if (base === "zsh" || base === "bash" || base === "fish") {
    return base;
  }
  if (base === "pwsh" || base === "powershell") {
    return "powershell";
  }
  if (env.ZSH_VERSION) {
    return "zsh";
  }
  if (env.FISH_VERSION) {
    return "fish";
  }
  if (env.BASH_VERSION) {
    return "bash";
  }
  if (env.PSModulePath) {
    return "powershell";
  }

  return undefined;
}

export function resolveInstallPlan(
  shell: SupportedShell,
  name: string,
  options: ResolveInstallPlanOptions = {},
): CompletionInstallPlan {
  const env = options.env ?? process.env;
  const home = envOr(env.HOME, envOr(env.USERPROFILE, homedir()));
  const safeName = name.replace(/[^\w.-]/g, "_");
  const markerStart = `# >>> ${name} completions >>>`;
  const markerEnd = `# <<< ${name} completions <<<`;
  const xdgConfig = envOr(env.XDG_CONFIG_HOME, join(home, ".config"));
  const xdgData = envOr(env.XDG_DATA_HOME, join(home, ".local", "share"));

  switch (shell) {
    case "fish": {
      return {
        shell,
        scriptPath: join(xdgConfig, "fish", "completions", `${safeName}.fish`),
        markerStart,
        markerEnd,
        reloadHint: "Completions take effect automatically in Fish.",
      };
    }

    case "zsh": {
      const completionsDir = join(xdgData, "zsh", "site-functions");
      const scriptPath = join(completionsDir, `_${safeName}`);
      const rcPath = join(envOr(env.ZDOTDIR, home), ".zshrc");
      const qScript = shDoubleQuote(scriptPath);
      const rcBlock = [
        markerStart,
        `if [ -f ${qScript} ]; then`,
        "  if (( $+functions[compdef] )); then",
        `    source ${qScript}`,
        "  else",
        `    fpath=(${shDoubleQuote(completionsDir)} $fpath)`,
        "  fi",
        "fi",
        markerEnd,
      ].join("\n");

      return {
        shell,
        scriptPath,
        rcPath,
        rcBlock,
        markerStart,
        markerEnd,
        reloadHint: `Restart your shell or run: source ${shDoubleQuote(rcPath)}`,
      };
    }

    case "bash": {
      const bashCompDir = envOr(
        env.BASH_COMPLETION_USER_DIR,
        join(xdgData, "bash-completion"),
      );
      const scriptPath = join(bashCompDir, "completions", safeName);
      const rcPath = join(
        home,
        process.platform === "darwin" ? ".bash_profile" : ".bashrc",
      );
      const qScript = shDoubleQuote(scriptPath);

      return {
        shell,
        scriptPath,
        rcPath,
        rcBlock: [
          markerStart,
          `[ -f ${qScript} ] && . ${qScript}`,
          markerEnd,
        ].join("\n"),
        markerStart,
        markerEnd,
        reloadHint: `Restart your shell or run: source ${shDoubleQuote(rcPath)}`,
      };
    }

    case "powershell": {
      const psDocsDir = isWindowsPowerShell(env)
        ? "WindowsPowerShell"
        : "PowerShell";
      const rcPath = envOr(
        env.PROFILE,
        process.platform === "win32"
          ? join(
              home,
              "Documents",
              psDocsDir,
              "Microsoft.PowerShell_profile.ps1",
            )
          : join(xdgConfig, "powershell", "Microsoft.PowerShell_profile.ps1"),
      );
      const scriptPath = join(
        dirname(rcPath),
        "completions",
        `${safeName}.ps1`,
      );
      const qScript = psSingleQuote(scriptPath);

      return {
        shell,
        scriptPath,
        rcPath,
        rcBlock: [
          markerStart,
          `if (Test-Path ${qScript}) { . ${qScript} }`,
          markerEnd,
        ].join("\n"),
        markerStart,
        markerEnd,
        reloadHint: `Restart PowerShell or run: . ${psSingleQuote(rcPath)}`,
      };
    }
  }
}

const detectEol = (content: string): "\r\n" | "\n" =>
  content.includes("\r\n") ? "\r\n" : "\n";

function findMarkedRange(
  lines: readonly string[],
  markerStart: string,
  markerEnd: string,
): readonly [start: number, end: number] | undefined {
  let openStart = -1;
  for (const [i, line] of lines.entries()) {
    if (line === markerStart) {
      openStart = i;
    } else if (line === markerEnd && openStart !== -1) {
      return [openStart, i];
    }
  }

  return undefined;
}

function upsertMarkedBlock(
  content: string,
  markerStart: string,
  markerEnd: string,
  block: string,
): string | undefined {
  const eol = detectEol(content);
  const lines = content.split(/\r?\n/);
  const blockLines = block.split(/\r?\n/);
  const range = findMarkedRange(lines, markerStart, markerEnd);
  let next: string;
  if (range) {
    const [start, end] = range;
    next = [
      ...lines.slice(0, start),
      ...blockLines,
      ...lines.slice(end + 1),
    ].join(eol);
  } else if (content.trim().length === 0) {
    next = `${blockLines.join(eol)}${eol}`;
  } else {
    const sep = content.endsWith(`${eol}${eol}`)
      ? ""
      : content.endsWith(eol)
        ? eol
        : `${eol}${eol}`;
    next = `${content}${sep}${blockLines.join(eol)}${eol}`;
  }

  return next === content ? undefined : next;
}

function removeMarkedBlock(
  content: string,
  markerStart: string,
  markerEnd: string,
): string | undefined {
  const eol = detectEol(content);
  const lines = content.split(/\r?\n/);
  const range = findMarkedRange(lines, markerStart, markerEnd);
  if (!range) {
    return undefined;
  }

  let [start, end] = range;
  if (start > 0 && lines[start - 1].trim() === "") {
    start--;
  } else if (end + 1 < lines.length && lines[end + 1].trim() === "") {
    end++;
  }

  const joined = [...lines.slice(0, start), ...lines.slice(end + 1)].join(eol);
  const next = joined.trim().length === 0 ? "" : joined;

  return next === content ? undefined : next;
}

async function readIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }

    throw error;
  }
}

export async function installCompletions(
  options: InstallCompletionsOptions,
): Promise<InstallCompletionsResult> {
  const { shell, model, executable } = options;
  const plan = resolveInstallPlan(shell, model.meta.name, options);

  const script = renderCompletionScript(shell, model, executable);
  await mkdir(dirname(plan.scriptPath), { recursive: true });
  await writeFile(plan.scriptPath, `${script}\n`, "utf8");

  let rcUpdated = false;
  if (plan.rcPath && plan.rcBlock) {
    const existing = (await readIfExists(plan.rcPath)) ?? "";
    const next = upsertMarkedBlock(
      existing,
      plan.markerStart,
      plan.markerEnd,
      plan.rcBlock,
    );
    if (next !== undefined) {
      await mkdir(dirname(plan.rcPath), { recursive: true });
      await writeFile(plan.rcPath, next, "utf8");
      rcUpdated = true;
    }
  }

  return {
    shell,
    scriptPath: plan.scriptPath,
    rcPath: plan.rcPath,
    rcUpdated,
    reloadHint: plan.reloadHint,
  };
}

export async function uninstallCompletions(
  options: UninstallCompletionsOptions,
): Promise<UninstallCompletionsResult> {
  const { shell, name } = options;
  const plan = resolveInstallPlan(shell, name, options);

  let scriptRemoved = false;
  try {
    await rm(plan.scriptPath);
    scriptRemoved = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  let rcUpdated = false;
  if (plan.rcPath) {
    const existing = await readIfExists(plan.rcPath);
    if (existing !== undefined) {
      const next = removeMarkedBlock(
        existing,
        plan.markerStart,
        plan.markerEnd,
      );
      if (next !== undefined) {
        await writeFile(plan.rcPath, next, "utf8");
        rcUpdated = true;
      }
    }
  }

  return {
    shell,
    scriptPath: plan.scriptPath,
    rcPath: plan.rcPath,
    scriptRemoved,
    rcUpdated,
  };
}
