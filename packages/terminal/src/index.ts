import { WriteStream } from "node:tty";

export interface TerminalStream {
  readonly write: (text: string) => void;
  readonly writeLine: (text?: string) => void;
}

export interface Terminal {
  readonly stdout: TerminalStream;
  readonly stderr: TerminalStream;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
  readonly cwd: () => string;
  readonly isTTY: boolean;
  readonly isInputTTY: boolean;
  readonly isCI: boolean;
  readonly readStdin: () => Promise<string>;
  readonly color: boolean;
  readonly unicode: boolean;
  readonly columns: number;
}

export interface MemoryTerminal extends Terminal {
  readonly stdoutLines: string[];
  readonly stderrLines: string[];
  readonly stdoutText: () => string;
  readonly stderrText: () => string;
  readonly clear: () => void;
}

export interface MemoryTerminalOptions extends Partial<
  Omit<Terminal, "stdout" | "stderr" | "cwd">
> {
  readonly cwd?: string;
  readonly stdin?: string;
}

const CI_ENV_KEYS = [
  "CI",
  "CONTINUOUS_INTEGRATION",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "CIRCLECI",
  "TRAVIS",
  "TF_BUILD",
  "BUILDKITE",
  "JENKINS_URL",
  "CODEBUILD_BUILD_ID",
] as const;

function isTruthyEnv(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase() ?? "";

  return normalized !== "" && normalized !== "0" && normalized !== "false";
}

export function detectCI(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (env.CI !== undefined && !isTruthyEnv(env.CI)) {
    return false;
  }

  return CI_ENV_KEYS.some((key) => isTruthyEnv(env[key]));
}

export function detectColor(
  env: Readonly<Record<string, string | undefined>> = process.env,
  isTTY = Boolean(process.stdout.isTTY),
): boolean {
  if (!isTTY && env.FORCE_COLOR === undefined && env.CI === undefined) {
    return false;
  }

  return WriteStream.prototype.hasColors(
    isTTY && !env.TERM ? { ...env, TERM: "xterm-256color" } : env,
  );
}

export function detectUnicode(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (process.platform !== "win32") {
    return env.TERM !== "linux";
  }

  return (
    detectCI(env) ||
    Boolean(env.WT_SESSION) ||
    Boolean(env.TERMINUS_SUBLIME) ||
    env.ConEmuTask === "{cmd::Cmder}" ||
    env.TERM_PROGRAM === "Terminus-Sublime" ||
    env.TERM_PROGRAM === "vscode" ||
    env.TERM === "xterm-256color" ||
    env.TERM === "alacritty" ||
    env.TERMINAL_EMULATOR === "JetBrains-JediTerm"
  );
}

export const createTerminalStream = (
  write: (text: string) => void,
): TerminalStream => ({
  write,
  writeLine: (text = "") => write(`${text}\n`),
});

const defaultPlatformArgv = (): readonly string[] =>
  process.argv.slice(
    process.versions.electron &&
      !(process as { readonly defaultApp?: boolean }).defaultApp
      ? 1
      : 2,
  );

async function readProcessStdin(): Promise<string> {
  if (process.stdin.readableEnded) {
    return "";
  }
  process.stdin.setEncoding("utf8");
  let content = "";
  for await (const chunk of process.stdin) {
    content += String(chunk);
  }

  return content;
}

function splitLines(text: string): string[] {
  if (text.length === 0) {
    return [];
  }

  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

export function createTerminal(overrides: Partial<Terminal> = {}): Terminal {
  const env = overrides.env ?? process.env;
  const isTTY = overrides.isTTY ?? Boolean(process.stdout.isTTY);
  const isInputTTY = overrides.isInputTTY ?? Boolean(process.stdin.isTTY);
  const isCI = overrides.isCI ?? detectCI(env);
  const color = overrides.color ?? detectColor(env, isTTY);
  const unicode = overrides.unicode ?? detectUnicode(env);
  const columns = overrides.columns ?? process.stdout.columns ?? 80;

  return {
    stdout:
      overrides.stdout ??
      createTerminalStream((text) => {
        process.stdout.write(text);
      }),
    stderr:
      overrides.stderr ??
      createTerminalStream((text) => {
        process.stderr.write(text);
      }),
    env,
    argv: overrides.argv ?? defaultPlatformArgv(),
    cwd: overrides.cwd ?? (() => process.cwd()),
    isTTY,
    isInputTTY,
    isCI,
    readStdin: overrides.readStdin ?? readProcessStdin,
    color,
    unicode,
    columns,
  };
}

export function createMemoryTerminal(
  options: MemoryTerminalOptions = {},
): MemoryTerminal {
  let stdoutBuffer = "";
  let stderrBuffer = "";
  const env = options.env ?? {};
  const cwdValue = options.cwd ?? "/";
  const isTTY = options.isTTY ?? false;
  const isInputTTY =
    options.isInputTTY ?? (options.stdin === undefined ? isTTY : false);
  const isCI = options.isCI ?? detectCI(env);
  const stdinValue = options.stdin ?? "";

  return {
    stdout: createTerminalStream((text) => {
      stdoutBuffer += text;
    }),
    stderr: createTerminalStream((text) => {
      stderrBuffer += text;
    }),
    env,
    argv: options.argv ?? [],
    cwd: () => cwdValue,
    isTTY,
    isInputTTY,
    isCI,
    readStdin: options.readStdin ?? (async () => stdinValue),
    color: options.color ?? false,
    unicode: options.unicode ?? true,
    columns: options.columns ?? 80,
    get stdoutLines() {
      return splitLines(stdoutBuffer);
    },
    get stderrLines() {
      return splitLines(stderrBuffer);
    },
    stdoutText: () => stdoutBuffer,
    stderrText: () => stderrBuffer,
    clear: () => {
      stdoutBuffer = "";
      stderrBuffer = "";
    },
  };
}
