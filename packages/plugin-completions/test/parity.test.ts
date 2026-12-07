/* eslint-disable no-template-curly-in-string -- Shell test scripts use literal ${...} parameter expansion */
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import { Complete, Types, command, exclusive, middleware, use } from "clerc";
import { describe, expect, it } from "vitest";

import type { SupportedShell } from "../src";
import { completions } from "../src";

const hasShell = (shell: string): boolean =>
  spawnSync(shell, ["--version"], { stdio: "ignore" }).status === 0;

const shQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

const psQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

const tokensToLine = (tokens: readonly string[]): string =>
  tokens.at(-1) === "" ? `${tokens.slice(0, -1).join(" ")} ` : tokens.join(" ");

function createParityApp(executable: string) {
  const globalFlags = middleware({
    flags: {
      verbose: { type: Boolean, short: "v", description: "Verbose output" },
    },
  });

  const migrate = command("migrate", {
    description: "Migrate",
    run() {},
  });
  const db = command("db", {
    description: "Database",
    commands: [migrate, command("seed", { description: "Seed", run() {} })],
    default: migrate,
  });

  const deploy = command("deploy [env] [service]", {
    aliases: ["d"],
    description: "Deploy app",
    args: {
      env: Types.Enum("staging", "prod"),
      service: {
        complete: () => ["api-svc"],
      },
    },
    flags: [
      {
        dryRun: { type: Boolean, description: "Dry run" },
        cache: {
          type: Boolean,
          default: true,
          description: "Use cache",
        },
        tags: {
          type: Types.Enum("v1", "v2", "latest"),
          multiple: true,
          delimiter: ",",
          description: "Tags",
        },
        config: {
          type: String,
          complete: Complete.file("ts", "json"),
        },
        outDir: {
          type: String,
          complete: Complete.dir(),
        },
        region: {
          type: String,
          short: "r",
          complete: () => ["us-east-1"],
        },
      },
      exclusive(
        { json: { type: Boolean, description: "JSON" } },
        { yaml: { type: Boolean, description: "YAML" } },
      ),
    ],
    run() {},
  });

  const execCmd = command("exec <cmd> [args...]", {
    stopParsing: "first-positional",
    flags: { quiet: Boolean },
    run() {},
  });

  const runCmd = command("run <env> [args...]", {
    stopParsing: (token) => token.kind === "positional",
    flags: { verbose: Boolean },
    run() {},
  });

  return createTestCli({
    name: "mycli",
    version: "1.0.0",
    commands: [
      completions({ executable }),
      ...use(globalFlags, [deploy, execCmd, runCmd, db]),
    ],
  });
}

async function resolveJsValues(
  app: ReturnType<typeof createParityApp>,
  tokens: readonly string[],
): Promise<string[]> {
  const terminal = createMemoryTerminal();
  const res = await app.run(["complete", "--", ...tokens.slice(1)], {
    terminal,
  });
  if (!res.ok) {
    throw new Error(`complete failed for ${tokens.join(" ")}`);
  }

  const rawLines = terminal.stdoutText().split(/\r?\n/).filter(Boolean);
  const candidateLines = rawLines.at(-1)?.startsWith(":")
    ? rawLines.slice(0, -1)
    : rawLines;
  const lastToken = tokens.at(-1) ?? "";
  const eqMatch = /^(-[^=]+=)/.exec(lastToken);
  const flagPrefix = eqMatch ? eqMatch[1] : "";

  return candidateLines
    .map((line) => `${flagPrefix}${line.split("\t")[0]}`)
    .sort();
}

function createWorkDir(root: string): string {
  const workDir = join(root, "work");
  mkdirSync(join(workDir, "sub"), { recursive: true });
  writeFileSync(join(workDir, "a.ts"), "");
  writeFileSync(join(workDir, "b.json"), "");
  writeFileSync(join(workDir, "c.txt"), "");
  writeFileSync(join(workDir, "sub", "d.ts"), "");
  writeFileSync(join(workDir, "sub", "e.txt"), "");

  return workDir;
}

function createStubBinary(
  dir: string,
  shell: SupportedShell,
  logFile: string,
): string {
  if (shell === "powershell") {
    const stubBin = join(dir, "stub.ps1");
    writeFileSync(
      stubBin,
      [
        `Add-Content -Path ${psQuote(logFile)} -Value ($args -join ' ')`,
        `Write-Output "dyn-item\`tDynamic item"`,
        `Write-Output ":4"`,
      ].join("\n"),
      "utf8",
    );

    return stubBin;
  }

  const stubBin = join(dir, "stub.sh");
  writeFileSync(
    stubBin,
    `#!/usr/bin/env bash\necho "$*" >> ${shQuote(logFile)}\nprintf "dyn-item\\tDynamic item\\n:4\\n"\n`,
    "utf8",
  );
  chmodSync(stubBin, 0o755);

  return stubBin;
}

function readCallLog(logFile: string): string[] {
  try {
    return readFileSync(logFile, "utf8").trim().split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

interface FileCaseExpectation {
  readonly tokens: readonly string[];
  readonly expected: readonly string[];
  readonly normalize?: (out: readonly string[]) => readonly string[];
}

interface ShellHarness {
  readonly binary: string;
  readonly shell: SupportedShell;
  checkSyntax: (scriptFile: string) => void;
  complete: (
    scriptFile: string,
    workDir: string,
    tokens: readonly string[],
  ) => string[];
  readonly fileCases: readonly FileCaseExpectation[];
}

const SLASH_DIR_FILE_CASES: readonly FileCaseExpectation[] = [
  {
    tokens: ["mycli", "deploy", "--config", ""],
    expected: ["a.ts", "b.json", "sub/"],
  },
  {
    tokens: ["mycli", "deploy", "--config=sub/"],
    expected: ["--config=sub/d.ts"],
  },
  {
    tokens: ["mycli", "deploy", "--out-dir", ""],
    expected: ["sub/"],
  },
  {
    tokens: ["mycli", "deploy", "--out-dir="],
    expected: ["--out-dir=sub/"],
  },
];

const SHELL_HARNESSES: readonly ShellHarness[] = [
  {
    binary: "bash",
    shell: "bash",
    checkSyntax(scriptFile) {
      execFileSync("bash", ["-n", scriptFile]);
    },
    complete(scriptFile, workDir, tokens) {
      // Simulate real interactive Bash readline COMP_WORDBREAKS splitting on '=' and ':'
      const compWords: string[] = [];
      for (const tok of tokens) {
        if (tok === "") {
          compWords.push("");

          continue;
        }
        const parts = tok.split(/([=:])/).filter((p) => p.length > 0);
        compWords.push(...parts);
      }
      const line = tokensToLine(tokens);
      const quoted = compWords.map(shQuote).join(" ");
      const out = execFileSync(
        "bash",
        [
          "-c",
          `source ${shQuote(scriptFile)}; COMP_LINE=${shQuote(line)}; COMP_POINT=${line.length}; COMP_WORDS=(${quoted}); COMP_CWORD=${compWords.length - 1}; __mycli_complete; printf '%s\\n' "\${COMPREPLY[@]}"`,
        ],
        { encoding: "utf8", cwd: workDir },
      );

      const lastToken = tokens.at(-1) ?? "";
      const wbMatch = /^(.*[=:])/.exec(lastToken);
      const wbPrefix = wbMatch ? wbMatch[1] : "";

      return out
        .split(/\r?\n/)
        .filter(Boolean)
        .map((item) => `${wbPrefix}${item}`)
        .sort();
    },
    fileCases: [
      {
        tokens: ["mycli", "deploy", "--config", ""],
        expected: ["a.ts", "b.json", "sub"],
      },
      {
        tokens: ["mycli", "deploy", "--config=sub/"],
        expected: ["--config=sub/d.ts"],
      },
      {
        tokens: ["mycli", "deploy", "--out-dir", ""],
        expected: ["sub"],
      },
      {
        tokens: ["mycli", "deploy", "--out-dir="],
        expected: ["--out-dir=sub"],
      },
    ],
  },
  {
    binary: "fish",
    shell: "fish",
    checkSyntax(scriptFile) {
      execFileSync("fish", ["-n", scriptFile]);
    },
    complete(scriptFile, workDir, tokens) {
      const line = tokensToLine(tokens);
      const out = execFileSync(
        "fish",
        ["-c", `source ${shQuote(scriptFile)}; complete -C ${shQuote(line)}`],
        { encoding: "utf8", cwd: workDir },
      );

      return out
        .split(/\r?\n/)
        .filter(Boolean)
        .map((lineText) => lineText.split("\t")[0])
        .sort();
    },
    fileCases: SLASH_DIR_FILE_CASES,
  },
  {
    binary: "zsh",
    shell: "zsh",
    checkSyntax(scriptFile) {
      execFileSync("zsh", ["-n", scriptFile]);
    },
    complete(scriptFile, workDir, tokens) {
      const quoted = tokens.map(shQuote).join(" ");
      const script = [
        "compdef() { :; }",
        "_describe() {",
        '  local _prefix="" _arr=""',
        "  while (( $# > 0 )); do",
        '    case "$1" in',
        '      -P) _prefix="$2"; shift 2 ;;',
        "      -S) shift 2 ;;",
        "      -V|-Q) shift ;;",
        "      *)",
        '        if [[ -z "$_arr" ]]; then _arr="$2"; shift 2; else shift; fi ;;',
        "    esac",
        "  done",
        "  local _item",
        '  for _item in "${(@P)_arr}"; do',
        '    printf \'%s%s\\n\' "$_prefix" "${_item%%:*}"',
        "  done",
        "}",
        "_files() {",
        "  printf '__ZSH_FILES__:%s\\n' \"$*\"",
        "}",
        "_arguments() {",
        "  printf '__ZSH_ARGS__:%s\\n' \"$*\"",
        "}",
        `source ${shQuote(scriptFile)}`,
        `words=(${quoted})`,
        `CURRENT=${tokens.length}`,
        "_mycli",
      ].join("\n");

      const out = execFileSync("zsh", ["-f", "-c", script], {
        encoding: "utf8",
        cwd: workDir,
      });

      return out.split(/\r?\n/).filter(Boolean).sort();
    },
    fileCases: [
      {
        tokens: ["mycli", "deploy", "--config", ""],
        expected: ["__ZSH_FILES__:", "-g *.(ts|json)"],
        normalize: (out) =>
          ["__ZSH_FILES__:", "-g *.(ts|json)"].filter((part) =>
            out.join("\n").includes(part),
          ),
      },
      {
        tokens: ["mycli", "deploy", "--config=sub/"],
        expected: ["__ZSH_FILES__:", "-P --config="],
        normalize: (out) =>
          ["__ZSH_FILES__:", "-P --config="].filter((part) =>
            out.join("\n").includes(part),
          ),
      },
      {
        tokens: ["mycli", "deploy", "--out-dir", ""],
        expected: ["__ZSH_FILES__:-/"],
        normalize: (out) =>
          ["__ZSH_FILES__:-/"].filter((part) => out.join("\n").includes(part)),
      },
      {
        tokens: ["mycli", "deploy", "--out-dir="],
        expected: ["__ZSH_FILES__:-/", "-P --out-dir="],
        normalize: (out) =>
          ["__ZSH_FILES__:-/", "-P --out-dir="].filter((part) =>
            out.join("\n").includes(part),
          ),
      },
    ],
  },
  {
    binary: "pwsh",
    shell: "powershell",
    checkSyntax(scriptFile) {
      execFileSync("pwsh", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile(${psQuote(scriptFile)}, [ref]$null, [ref]$e); if ($e.Count -gt 0) { $e | ForEach-Object { [Console]::Error.WriteLine($_.Message) }; exit 1 }`,
      ]);
    },
    complete(scriptFile, workDir, tokens) {
      const binDir = join(workDir, "..", "bin");
      mkdirSync(binDir, { recursive: true });
      if (process.platform === "win32") {
        writeFileSync(join(binDir, "mycli.cmd"), "@echo off\r\n", "utf8");
      } else {
        const dummy = join(binDir, "mycli");
        writeFileSync(dummy, "#!/usr/bin/env sh\n", "utf8");
        chmodSync(dummy, 0o755);
      }

      const line = tokensToLine(tokens);
      const commandText = [
        "$ErrorActionPreference = 'Stop'",
        `. ${psQuote(scriptFile)}`,
        `Set-Location -LiteralPath ${psQuote(workDir)}`,
        `$line = ${psQuote(line)}`,
        "try {",
        "  $res = TabExpansion2 -inputScript $line -cursorColumn $line.Length",
        "} catch {",
        "  $e = $_.Exception",
        "  while ($null -ne $e.InnerException) { $e = $e.InnerException }",
        "  if ($e -is [System.ArgumentNullException] -and $e.ParamName -eq 'completionText') { return }",
        "  throw",
        "}",
        "$res.CompletionMatches | ForEach-Object {",
        `  $t = $_.CompletionText.TrimEnd(' ') -replace '\`([^\`])', '$1'`,
        `  if ($t -ne '') { $t }`,
        "}",
      ].join("\n");

      const out = execFileSync(
        "pwsh",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          commandText,
        ],
        {
          encoding: "utf8",
          cwd: workDir,
          env: {
            ...process.env,
            PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
          },
        },
      );

      return out.split(/\r?\n/).filter(Boolean).sort();
    },
    fileCases: SLASH_DIR_FILE_CASES,
  },
];

const STATIC_PARITY_CASES: readonly (readonly string[])[] = [
  ["mycli", ""],
  ["mycli", "d"],
  ["mycli", "deploy", ""],
  ["mycli", "d", ""],
  ["mycli", "-v", "deploy", ""],
  ["mycli", "deploy", "--tags=v1,l"],
  ["mycli", "deploy", "--tags", "v1,"],
  ["mycli", "deploy", "--json", "--"],
  ["mycli", "deploy", "--no-"],
  ["mycli", "deploy", "--", ""],
  ["mycli", "help", "db", ""],
  ["mycli", "help", "--", "db", ""],
  ["mycli", "exec", "git", "--"],
];

const DYNAMIC_CASES: readonly {
  readonly tokens: readonly string[];
  readonly expected: readonly string[];
}[] = [
  { tokens: ["mycli", "deploy", "--region", ""], expected: ["dyn-item"] },
  {
    tokens: ["mycli", "deploy", "--region="],
    expected: ["--region=dyn-item"],
  },
  { tokens: ["mycli", "deploy", "prod", ""], expected: ["dyn-item"] },
  { tokens: ["mycli", "run", "prod", ""], expected: ["dyn-item"] },
];

describe("plugin-completions cross-shell parity", () => {
  for (const harness of SHELL_HARNESSES) {
    it.skipIf(!hasShell(harness.binary))(
      `matches JS resolveCompletions in ${harness.shell} with 0 static and 1 dynamic invocation per slot`,
      async () => {
        const dir = mkdtempSync(join(tmpdir(), `clerc-${harness.shell}-`));
        try {
          const logFile = join(dir, "calls.log");
          const stubBin = createStubBinary(dir, harness.shell, logFile);
          const app = createParityApp(stubBin);

          const terminal = createMemoryTerminal();
          const res = await app.run(["completions", harness.shell], {
            terminal,
          });

          expect(res.ok).toBeTruthy();

          const ext = harness.shell === "powershell" ? "ps1" : harness.shell;
          const scriptFile = join(dir, `mycli.${ext}`);
          writeFileSync(scriptFile, terminal.stdoutText(), "utf8");
          harness.checkSyntax(scriptFile);

          const workDir = createWorkDir(dir);
          const runShell = (tokens: readonly string[]): string[] =>
            harness.complete(scriptFile, workDir, tokens);

          for (const tokens of STATIC_PARITY_CASES) {
            const expected = await resolveJsValues(app, tokens);
            const actual = runShell(tokens);

            expect({ tokens, actual }).toEqual({ tokens, actual: expected });
          }

          for (const fileCase of harness.fileCases) {
            const raw = runShell(fileCase.tokens);
            const actual = fileCase.normalize ? fileCase.normalize(raw) : raw;

            expect({ tokens: fileCase.tokens, actual }).toEqual({
              tokens: fileCase.tokens,
              actual: fileCase.expected,
            });
          }

          expect(readCallLog(logFile)).toEqual([]);

          for (const { tokens, expected } of DYNAMIC_CASES) {
            expect({ tokens, actual: runShell(tokens) }).toEqual({
              tokens,
              actual: expected,
            });
          }

          expect(readCallLog(logFile)).toHaveLength(DYNAMIC_CASES.length);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
    );
  }
});
