/* eslint-disable no-template-curly-in-string -- Shell test scripts use literal ${...} parameter expansion */
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import {
  Complete,
  Types,
  atLeastOne,
  command,
  exclusive,
  middleware,
  oneOf,
  use,
} from "clerc";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
  ShellCompDirective,
  completions,
  detectShell,
  formatCompletionOutput,
  resolveInstallPlan,
} from "../src";

const hasShell = (shell: string): boolean =>
  spawnSync(shell, ["--version"], { stdio: "ignore" }).status === 0;

async function withTempDir<T>(
  prefix: string,
  fn: (dir: string) => T | Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function generateScript(
  app: ReturnType<typeof createTestCli>,
  shell: "bash" | "zsh" | "fish" | "powershell",
  dir: string,
  filename = `mycli.${shell}`,
): Promise<{ script: string; file: string }> {
  const terminal = createMemoryTerminal();
  await app.run(["completions", shell], { terminal });
  const script = terminal.stdoutText();
  const file = join(dir, filename);
  writeFileSync(file, script, "utf8");

  return { script, file };
}

const runBashScript = (cmd: string, cwd?: string): string[] =>
  execFileSync("bash", ["-c", cmd], { encoding: "utf8", cwd })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);

const runFishComplete = (
  scriptFile: string,
  line: string,
  cwd?: string,
): string[] =>
  execFileSync(
    "fish",
    ["-c", `source '${scriptFile}'; complete -C '${line}'`],
    {
      encoding: "utf8",
      cwd,
    },
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);

describe("plugin-completions v2", () => {
  it("generates pure-static zsh, bash, fish, and powershell scripts when no dynamic handlers exist", async () => {
    const terminal = createMemoryTerminal();
    const build = command("build [env]", {
      aliases: ["b"],
      description: "Build project",
      args: {
        env: {
          description: "Target env",
          type: Types.Enum("dev", "prod"),
        },
      },
      flags: {
        dryRun: { type: Boolean, short: "n", description: "Dry run" },
        cache: { type: Boolean, default: true, description: "Use cache" },
      },
      run() {},
    });

    const auth = middleware({
      flags: {
        token: {
          type: String,
          required: true,
          description: "Scoped auth token",
        },
      },
    });
    const [scopedBuild] = use(auth, [build]);

    const app = createTestCli({
      commands: [
        scopedBuild,
        command("internal", { hidden: true, run() {} }),
        completions(),
      ],
      default: scopedBuild,
    });

    for (const shell of ["zsh", "bash", "fish", "powershell"] as const) {
      terminal.clear();
      const res = await app.run(["completions", shell], { terminal });
      const script = terminal.stdoutText();

      expect(res.ok).toBeTruthy();
      expect(script).not.toMatch(/\bcomplete (?:'--'|-- )/);
      expect(script).toContain("build");
      expect(script).toContain("--dry-run");
      expect(script).toContain("--no-cache");
      expect(script).toContain("dev");
      expect(script).toContain("prod");
    }

    terminal.clear();
    await app.run(["completions", "fish"], { terminal });

    expect(terminal.stdoutText()).toContain(
      "function __test_perform_completion",
    );
    expect(terminal.stdoutText()).toContain("set -l shellCompDirectiveError");

    // Works even when global required flags (--token) are not set!
    terminal.clear();
    await app.run(["complete", "--", "--dry"], { terminal });

    expect(terminal.stdoutText()).toBe("--dry-run\tDry run\n:4\n");

    terminal.clear();
    await app.run(["complete", "--", "build", "--no-"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "--no-dry-run	Dry run
      --no-cache	Use cache
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "b", ""], { terminal });

    expect(terminal.stdoutText()).toBe("dev\nprod\n:4\n");
  });

  it("supports static declarative complete values on flags, args, and commands without dynamic fallback", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [
        completions(),
        command("deploy [region]", {
          args: {
            region: {
              complete: [
                { value: "us-east-1", description: "US East" },
                { value: "eu-west-1", description: "Europe" },
              ],
            },
          },
          flags: {
            config: {
              type: String,
              complete: Complete.file("ts", "json"),
            },
            outDir: {
              type: String,
              complete: Complete.dir(),
            },
            anyFile: {
              type: String,
              complete: Complete.file(),
            },
            hidden: {
              type: String,
              complete: Complete.none,
            },
          },
          run() {},
        }),
        command("open [target]", {
          complete: Complete.list(["alpha", "beta"], {
            keepOrder: true,
            noSpace: true,
          }),
          run() {},
        }),
      ],
    });

    await app.run(["complete", "--", "deploy", "eu"], { terminal });

    expect(terminal.stdoutText()).toBe("eu-west-1\tEurope\n:4\n");

    terminal.clear();
    await app.run(["complete", "--", "deploy", "--config", ""], { terminal });

    expect(terminal.stdoutText()).toBe(
      `ts\njson\n:${ShellCompDirective.FilterFileExt}\n`,
    );

    terminal.clear();
    await app.run(["complete", "--", "deploy", "--out-dir", ""], { terminal });

    expect(terminal.stdoutText()).toBe(`:${ShellCompDirective.FilterDirs}\n`);

    terminal.clear();
    await app.run(["complete", "--", "open", ""], { terminal });

    expect(terminal.stdoutText()).toBe(
      `alpha\nbeta\n:${ShellCompDirective.NoFileComp | ShellCompDirective.KeepOrder | ShellCompDirective.NoSpace}\n`,
    );

    for (const shell of ["zsh", "bash", "fish", "powershell"] as const) {
      terminal.clear();
      await app.run(["completions", shell], { terminal });
      const script = terminal.stdoutText();

      expect(script).not.toMatch(/\bcomplete (?:'--'|-- )/);
      expect(script).toContain("us-east-1");
      expect(script).toContain("eu-west-1");
      expect(script).toContain("alpha");
    }
  });

  it("completes multi-level subcommand paths for built-in help [command...]", async () => {
    const terminal = createMemoryTerminal();
    const serverMw = middleware({
      flags: { server: { type: String, required: true } },
    });
    const app = createTestCli({
      commands: [
        completions(),
        ...use(serverMw, [
          command("deploy", {
            description: "Deploy application",
            run() {},
          }),
          command("db", {
            description: "Database management",
            commands: [
              command("migrate", {
                description: "Run pending migrations",
                run() {},
              }),
              command("seed", {
                description: "Seed development data",
                run() {},
              }),
            ],
          }),
          command("secret", {
            hidden: true,
            run() {},
          }),
          command("unlisted", {
            complete: false,
            run() {},
          }),
        ]),
      ],
    });

    await app.run(["complete", "--", "help", ""], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "completions	Generate shell completion scripts
      deploy	Deploy application
      db	Database management
      version	Show version
      help	Show help for a command
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "help", "d"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "deploy	Deploy application
      db	Database management
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "help", "db", ""], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "migrate	Run pending migrations
      seed	Seed development data
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "help", "db", "m"], { terminal });

    expect(terminal.stdoutText()).toBe("migrate\tRun pending migrations\n:4\n");
  });

  it("supports async custom complete() on commands, args, and flags with typed context and file directives", async () => {
    const terminal = createMemoryTerminal();
    const profileMw = middleware({
      flags: { profile: { type: String, default: "default" } },
    });

    const app = createTestCli({
      use: [profileMw],
      commands: [
        completions(),
        command("deploy <env> <service>", {
          use: [profileMw],
          flags: {
            region: {
              type: String,
              short: "r",
              async complete({ current }) {
                await Promise.resolve();

                return [
                  { value: "us-east-1", description: "US East" },
                  { value: "eu-west-1", description: "Europe" },
                ].filter((item) => item.value.startsWith(current));
              },
            },
            config: {
              type: String,
              complete: () => Complete.file("ts", "json"),
            },
            tags: {
              type: Types.Enum("v1", "v2", "latest"),
              multiple: true,
              delimiter: ",",
            },
          },
          args: {
            env: Types.Enum("staging", "prod"),
            service: {
              async complete({ args, flags }) {
                await Promise.resolve();

                return [`${args.env ?? "dev"}-${flags.region ?? "global"}-api`];
              },
            },
          },
          complete(ctx) {
            expectTypeOf(ctx.args).toEqualTypeOf<
              Partial<{ env: "staging" | "prod"; service: string }>
            >();
            expectTypeOf(ctx.flags).toEqualTypeOf<
              Partial<{
                region: string | undefined;
                config: string | undefined;
                tags: ("v1" | "v2" | "latest")[];
                profile: string;
              }>
            >();

            return undefined;
          },
          run(ctx) {
            expectTypeOf(ctx.flags.region).toEqualTypeOf<string | undefined>();
          },
        }),
        command("checkout <branch>", {
          async complete() {
            await Promise.resolve();

            return Complete.list(
              [
                { value: "main", description: "Default branch" },
                { value: "release/v2", description: "Release branch" },
              ],
              { keepOrder: true },
            );
          },
          run() {},
        }),
      ],
    });

    for (const shell of ["zsh", "bash", "fish", "powershell"] as const) {
      terminal.clear();
      const res = await app.run(["completions", shell], { terminal });

      expect(res.ok).toBeTruthy();
      expect(terminal.stdoutText()).toMatch(/\bcomplete (?:'--'|-- )/);
    }

    terminal.clear();
    await app.run(["complete", "--", "deploy", "--region", ""], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "us-east-1	US East
      eu-west-1	Europe
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "deploy", "--region=eu"], { terminal });

    expect(terminal.stdoutText()).toBe("eu-west-1\tEurope\n:4\n");

    terminal.clear();
    await app.run(["complete", "--", "deploy", "--config", ""], { terminal });

    expect(terminal.stdoutText()).toBe(
      `ts\njson\n:${ShellCompDirective.FilterFileExt}\n`,
    );

    terminal.clear();
    await app.run(["complete", "--", "deploy", "--tags=v1,l"], { terminal });

    expect(terminal.stdoutText()).toBe("v1,latest\n:4\n");

    terminal.clear();
    await app.run(["complete", "--", "deploy", "prod", "-r", "eu-west-1", ""], {
      terminal,
    });

    expect(terminal.stdoutText()).toBe("prod-eu-west-1-api\n:4\n");

    terminal.clear();
    await app.run(["complete", "--", "checkout", ""], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "main	Default branch
      release/v2	Release branch
      :36
      "
    `);
  });

  it("reports structured error when shell type is missing", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({ commands: [completions()] });

    const res = await app.run(["completions"], { terminal });

    expect(res.ok).toBeFalsy();
    expect(res.exitCode).toBe(2);
    expect(terminal.stderrText()).toMatchInlineSnapshot(`
      "error missing required argument '<shell>'

      usage test completions [command] [options] <shell>

            For more information, try 'test completions --help'.
      "
    `);
  });

  it("omits already-used non-repeatable flags and exclusive conflicts, keeps counters/arrays, and parses default command flags", async () => {
    const terminal = createMemoryTerminal();
    const deploy = command("deploy [env]", {
      args: { env: Types.Enum("staging", "prod") },
      flags: [
        {
          port: { type: Number, short: "p", description: "Server port" },
          tags: {
            type: String,
            multiple: true,
            short: "t",
            description: "Tags",
          },
          verbose: { type: Types.Counter, short: "v", description: "Verbose" },
        },
        exclusive(
          { json: { type: Boolean, description: "JSON" } },
          { yaml: { type: Boolean, description: "YAML" } },
        ),
      ],
      run() {},
    });

    const app = createTestCli({
      commands: [completions(), deploy],
      default: deploy,
    });

    await app.run(["complete", "--", "deploy", "--json", "--quiet", "--"], {
      terminal,
    });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "--port	Server port
      --tags	Tags
      --verbose	Verbose
      --help	Show help
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "-p", "8080", ""], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "completions	Generate shell completion scripts
      deploy
      version	Show version
      help	Show help for a command
      staging
      prod
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "deploy", "--json", "-p", ""], {
      terminal,
    });

    expect(terminal.stdoutText()).toBe(":4\n");
  });

  it("stops flag completion once stopParsing triggers for presets and predicates", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [
        completions(),
        command("exec <cmd> [args...]", {
          stopParsing: "first-positional",
          flags: { quiet: { type: Boolean, short: "q", description: "Quiet" } },
          run() {},
        }),
        command("dev [args...]", {
          stopParsing: "unknown-flag",
          flags: { config: { type: String, description: "Config file" } },
          run() {},
        }),
        command("run <env> <script> [args...]", {
          stopParsing: (token) =>
            token.kind === "positional" && token.positionalCount === 1,
          flags: { verbose: { type: Boolean, description: "Verbose" } },
          run() {},
        }),
      ],
    });

    await app.run(["complete", "--", "exec", "--"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "--quiet	Quiet
      --help	Show help
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "exec", "git", "--"], { terminal });

    expect(terminal.stdoutText()).toBe(":4\n");

    terminal.clear();
    await app.run(["complete", "--", "dev", "--"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "--config	Config file
      --help	Show help
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "dev", "--watch", "--"], { terminal });

    expect(terminal.stdoutText()).toBe(":4\n");

    terminal.clear();
    await app.run(["complete", "--", "run", "prod", "--"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "--verbose	Verbose
      --help	Show help
      :4
      "
    `);

    terminal.clear();
    await app.run(["complete", "--", "run", "prod", "app.ts", "--"], {
      terminal,
    });

    expect(terminal.stdoutText()).toBe(":4\n");
  });

  it("completes scoped flags and subcommands when scoped flags precede subcommand names", async () => {
    const terminal = createMemoryTerminal();
    const prLs = command("ls", { description: "List PRs", run() {} });
    const pr = command("pr", {
      description: "Manage pull requests",
      flags: {
        repo: {
          type: String,
          short: "R",
          description: "Target repository",
        },
      },
      commands: [
        prLs,
        command("merge <id>", { description: "Merge PR", run() {} }),
      ],
      default: prLs,
    });

    const app = createTestCli({ commands: [completions(), pr] });

    await app.run(["complete", "--", "pr", "--repo", "org/app", ""], {
      terminal,
    });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "ls	List PRs
      merge	Merge PR
      :4
      "
    `);
  });

  it("installs and uninstalls shell completions idempotently across shells with auto-detection and --dry-run", async () => {
    expect(detectShell({ SHELL: "/usr/bin/fish" })).toBe("fish");
    expect(detectShell({ SHELL: "/bin/zsh" })).toBe("zsh");
    expect(detectShell({ SHELL: "/bin/bash" })).toBe("bash");
    expect(
      detectShell({ SHELL: "C:\\Program Files\\PowerShell\\7\\pwsh.exe" }),
    ).toBe("powershell");
    expect(detectShell({ PSModulePath: "C:\\Modules" })).toBe("powershell");
    expect(detectShell({})).toBeUndefined();

    const dir = mkdtempSync(join(tmpdir(), "clerc-install-comp-"));
    try {
      const auth = middleware({
        flags: { token: { type: String, required: true } },
      });
      const app = createTestCli({
        name: "acme",
        version: "1.0.0",
        commands: [
          completions(),
          use(auth, command("deploy", { description: "Deploy app", run() {} })),
        ],
      });

      const compTerm = createMemoryTerminal();
      await app.run(["complete", "--", "completions", ""], {
        terminal: compTerm,
      });

      expect(compTerm.stdoutText()).toMatchInlineSnapshot(`
        "install	Install shell completions
        uninstall	Remove installed shell completions
        zsh
        bash
        fish
        powershell
        :4
        "
      `);

      const noShellTerm = createMemoryTerminal({ env: {} });
      const noShellRes = await app.run(["completions", "install"], {
        terminal: noShellTerm,
      });

      expect(noShellRes.ok).toBeFalsy();
      expect(noShellRes.exitCode).toBe(1);
      expect(noShellTerm.stderrText()).toMatchInlineSnapshot(`
        "error could not detect shell from environment

          tip specify a shell explicitly: 'acme completions install <zsh|bash|fish|powershell>'
        "
      `);

      const fishEnv = {
        HOME: dir,
        XDG_CONFIG_HOME: join(dir, "xdg-config"),
        SHELL: "/usr/bin/fish",
      };
      const fishTerm = createMemoryTerminal({ env: fishEnv });
      const dryRes = await app.run(["completions", "install", "--dry-run"], {
        terminal: fishTerm,
      });
      const fishScript = join(
        dir,
        "xdg-config",
        "fish",
        "completions",
        "acme.fish",
      );

      expect(dryRes.ok).toBeTruthy();
      expect(existsSync(fishScript)).toBeFalsy();
      expect(fishTerm.stdoutText()).toContain(fishScript);

      fishTerm.clear();
      const fishInstallRes = await app.run(["completions", "install"], {
        terminal: fishTerm,
      });

      expect(fishInstallRes.ok).toBeTruthy();
      expect(readFileSync(fishScript, "utf8")).toContain(
        "# fish completion for acme",
      );
      expect(
        existsSync(join(dir, "xdg-config", "fish", "config.fish")),
      ).toBeFalsy();

      fishTerm.clear();
      const fishUninstallRes = await app.run(["completions", "uninstall"], {
        terminal: fishTerm,
      });

      expect(fishUninstallRes.ok).toBeTruthy();
      expect(existsSync(fishScript)).toBeFalsy();

      fishTerm.clear();
      const fishUninstallAgain = await app.run(["completions", "uninstall"], {
        terminal: fishTerm,
      });

      expect(fishUninstallAgain.ok).toBeTruthy();
      expect(fishTerm.stdoutText()).toMatchInlineSnapshot(
        `
        " info No fish completions found to remove
        "
      `,
      );

      const zshDir = join(dir, "zdot");
      const zshRc = join(zshDir, ".zshrc");
      mkdirSync(zshDir, { recursive: true });
      writeFileSync(zshRc, "export EDITOR=nvim\n", "utf8");
      const zshEnv = {
        HOME: dir,
        XDG_DATA_HOME: join(dir, "xdg-data"),
        ZDOTDIR: zshDir,
      };
      const zshTerm = createMemoryTerminal({ env: zshEnv });

      await app.run(["completions", "install", "zsh"], { terminal: zshTerm });
      await app.run(["completions", "install", "zsh"], { terminal: zshTerm });

      const zshScript = join(dir, "xdg-data", "zsh", "site-functions", "_acme");
      const zshRcAfterInstall = readFileSync(zshRc, "utf8");

      expect(readFileSync(zshScript, "utf8")).toContain("#compdef acme");
      expect(
        zshRcAfterInstall.match(/# >>> acme completions >>>/g),
      ).toHaveLength(1);
      expect(zshRcAfterInstall).toContain("export EDITOR=nvim");

      await app.run(["completions", "uninstall", "zsh"], { terminal: zshTerm });

      expect(existsSync(zshScript)).toBeFalsy();
      expect(readFileSync(zshRc, "utf8")).toBe("export EDITOR=nvim\n");

      const bashHome = join(dir, "bash-home");
      const bashEnv = {
        HOME: bashHome,
        XDG_DATA_HOME: join(bashHome, ".local", "share"),
      };
      const bashPlan = resolveInstallPlan("bash", "acme", {
        env: bashEnv,
      });
      mkdirSync(bashHome, { recursive: true });
      writeFileSync(bashPlan.rcPath!, "alias ll='ls -la'\n", "utf8");
      const bashTerm = createMemoryTerminal({ env: bashEnv });

      await app.run(["completions", "install", "bash"], { terminal: bashTerm });

      expect(readFileSync(bashPlan.scriptPath, "utf8")).toContain(
        "# bash completion for acme",
      );
      expect(readFileSync(bashPlan.rcPath!, "utf8")).toContain(
        "# >>> acme completions >>>",
      );

      if (hasShell("bash")) {
        execFileSync("bash", ["-n", bashPlan.rcPath!]);
        execFileSync("bash", ["-n", bashPlan.scriptPath]);
      }

      await app.run(["completions", "uninstall", "bash"], {
        terminal: bashTerm,
      });

      expect(existsSync(bashPlan.scriptPath)).toBeFalsy();
      expect(readFileSync(bashPlan.rcPath!, "utf8")).toBe(
        "alias ll='ls -la'\n",
      );

      const psProfile = join(dir, "ps", "Microsoft.PowerShell_profile.ps1");
      const psEnv = { HOME: dir, PROFILE: psProfile };
      const psTerm = createMemoryTerminal({ env: psEnv });

      await app.run(["completions", "install", "powershell"], {
        terminal: psTerm,
      });

      const psScript = join(dir, "ps", "completions", "acme.ps1");

      expect(readFileSync(psScript, "utf8")).toContain(
        "Register-ArgumentCompleter",
      );
      expect(readFileSync(psProfile, "utf8")).toContain("Test-Path");

      await app.run(["completions", "uninstall", "powershell"], {
        terminal: psTerm,
      });

      expect(existsSync(psScript)).toBeFalsy();
      expect(readFileSync(psProfile, "utf8")).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("opts completions, install, uninstall, and complete out of global required flags and constraints", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clerc-global-optout-"));
    try {
      const app = createTestCli({
        name: "acme",
        flags: [
          {
            token: { type: String, required: true, description: "API token" },
          },
          oneOf(
            { prod: { type: Boolean, description: "Prod" } },
            { staging: { type: Boolean, description: "Staging" } },
          ),
          atLeastOne({
            json: { type: Boolean, description: "JSON" },
            text: { type: Boolean, description: "Text" },
          }),
        ],
        commands: [
          completions(),
          command("deploy", { description: "Deploy app", run() {} }),
        ],
      });

      const term = createMemoryTerminal({
        env: {
          HOME: dir,
          XDG_CONFIG_HOME: join(dir, "xdg"),
          SHELL: "/usr/bin/fish",
        },
      });

      const genRes = await app.run(["completions", "bash"], { terminal: term });

      expect(genRes.ok).toBeTruthy();
      expect(term.stdoutText()).toContain("# bash completion for acme");

      term.clear();
      const compRes = await app.run(["complete", "--", ""], { terminal: term });

      expect(compRes.ok).toBeTruthy();
      expect(term.stdoutText()).toContain("deploy	Deploy app");

      term.clear();
      const installRes = await app.run(["completions", "install", "fish"], {
        terminal: term,
      });

      expect(installRes.ok).toBeTruthy();

      term.clear();
      const uninstallRes = await app.run(["completions", "uninstall", "fish"], {
        terminal: term,
      });

      expect(uninstallRes.ok).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("sanitizes scoped/special CLI names with allowlist identifiers and quotes registration across shells", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clerc-scoped-name-"));
    try {
      for (const cliName of ["@acme/cli", "2fast-cli", "my;cli$(id)"]) {
        const app = createTestCli({
          name: cliName,
          commands: [completions(), command("run", { run() {} })],
        });

        const expectedIdent = cliName
          .replace(/\W/g, "_")
          .replace(/^(\d)/, "_$1");

        const term = createMemoryTerminal();
        await app.run(["completions", "bash"], { terminal: term });
        const bashScript = term.stdoutText();

        expect(bashScript).toContain(`__${expectedIdent}_complete()`);
        expect(bashScript).toContain(
          `complete -o default -F __${expectedIdent}_complete '${cliName}'`,
        );

        if (hasShell("bash")) {
          const file = join(dir, `${expectedIdent}.bash`);
          writeFileSync(file, bashScript, "utf8");
          execFileSync("bash", ["-n", file]);
        }

        term.clear();
        await app.run(["completions", "zsh"], { terminal: term });
        const zshScript = term.stdoutText();

        expect(zshScript).toContain(`compdef _${expectedIdent} '${cliName}'`);
        expect(zshScript).toContain(`_${expectedIdent}() {`);

        term.clear();
        await app.run(["completions", "fish"], { terminal: term });
        const fishScript = term.stdoutText();

        expect(fishScript).toContain(
          `function __${expectedIdent}_perform_completion`,
        );
        expect(fishScript).toContain(`complete -c '${cliName}' -e`);

        if (hasShell("fish")) {
          const file = join(dir, `${expectedIdent}.fish`);
          writeFileSync(file, fishScript, "utf8");
          execFileSync("fish", ["-n", file]);
        }

        term.clear();
        await app.run(["completions", "powershell"], { terminal: term });
        const psScript = term.stdoutText();

        expect(psScript).toContain(
          `filter __${expectedIdent}_escapeStringWithSpecialChars`,
        );
        expect(psScript).toContain(`-CommandName '${cliName}'`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const createAcronymApp = () =>
    createTestCli({
      name: "mycli",
      commands: [
        completions(),
        command("fetch", {
          flags: {
            apiURL: {
              type: Types.Enum("https://a.example", "https://b.example"),
              description: "API URL",
            },
          },
          run() {},
        }),
      ],
    });

  it("matches core kebabCase for acronym flags in static scripts", async () => {
    const app = createAcronymApp();
    const term = createMemoryTerminal();
    for (const shell of ["bash", "zsh", "fish", "powershell"] as const) {
      term.clear();
      await app.run(["completions", shell], { terminal: term });

      expect(term.stdoutText()).toContain("api-u-r-l");
    }
  });

  it.skipIf(!hasShell("bash"))(
    "completes acronym flags via canonical kebabCase in live bash",
    async () => {
      await withTempDir("clerc-acronym-bash-", async (dir) => {
        const { file } = await generateScript(createAcronymApp(), "bash", dir);
        const out = runBashScript(
          `source '${file}'; COMP_WORDS=('mycli' 'fetch' '--api-u-r-l' ''); COMP_CWORD=3; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
        );

        expect(out.sort()).toEqual(["https://a.example", "https://b.example"]);
      });
    },
  );

  it.skipIf(!hasShell("fish"))(
    "completes acronym flags via canonical kebabCase in live fish",
    async () => {
      await withTempDir("clerc-acronym-fish-", async (dir) => {
        const { file } = await generateScript(createAcronymApp(), "fish", dir);

        expect(
          runFishComplete(file, "mycli fetch --api-u-r-l ").sort(),
        ).toEqual(["https://a.example", "https://b.example"]);
      });
    },
  );

  it("sanitizes control characters from candidate values and descriptions in formatCompletionOutput", () => {
    const out = formatCompletionOutput({
      candidates: [
        { value: "alpha\n:0", description: "first\ndesc\there" },
        { value: "beta\tfake", description: "second\r\nline" },
        { value: "\r\n\t", description: "dropped" },
      ],
      directive: ShellCompDirective.NoFileComp,
    });

    expect(out).toBe("alpha:0\tfirst desc here\nbetafake\tsecond line\n:4");
  });

  it("generates eval-free zsh scripts with safe arrays, word preservation, and combined file globs", async () => {
    const app = createTestCli({
      name: "mycli",
      commands: [
        completions(),
        command("deploy", {
          flags: {
            config: { type: String, complete: Complete.file("ts", "json") },
            region: { type: String, complete: () => ["us-east-1"] },
          },
          run() {},
        }),
      ],
    });

    const term = createMemoryTerminal();
    await app.run(["completions", "zsh"], { terminal: term });
    const script = term.stdoutText();

    expect(script).not.toMatch(/\beval\b/);
    expect(script).not.toContain("${=words");
    expect(script).not.toContain("_arguments ");
    expect(script).toContain('words=("${(@)words[1,CURRENT]}")');
    expect(script).toContain(
      "local -a completions=() flagPrefix=() noSpace=() keepOrder=()",
    );
    expect(script).toContain('flagPrefix=(-P "$_inline_prefix")');
    expect(script).toContain('_files -g "$_ext_glob" "${flagPrefix[@]}"');
    expect(script).toContain('local _ext_glob="*.(${(j:|:)_exts})"');
    expect(script).toContain(
      '_describe "${keepOrder[@]}" "completions" completions -Q "${flagPrefix[@]}" "${noSpace[@]}"',
    );
  });

  it.skipIf(!hasShell("bash"))(
    "handles Bash COMP_WORDBREAKS for = and : with and without _get_comp_words_by_ref",
    async () => {
      await withTempDir("clerc-bash-wb-", async (dir) => {
        const app = createTestCli({
          name: "mycli",
          commands: [
            completions(),
            command("deploy", {
              flags: {
                region: { type: Types.Enum("us-east-1", "eu-west-1") },
                env: { type: Types.Enum("A=B1", "A=B2", "C=D") },
              },
              run() {},
            }),
            command("pull [image]", {
              args: {
                image: {
                  complete: ["docker.io:latest", "docker.io:lts", "ghcr.io:v1"],
                },
              },
              run() {},
            }),
          ],
        });
        const { file } = await generateScript(app, "bash", dir);

        // 1. Default COMP_WORDBREAKS without _get_comp_words_by_ref (split COMP_WORDS)
        expect(
          runBashScript(
            `source '${file}'; COMP_LINE='mycli deploy --region=eu'; COMP_POINT=24; COMP_WORDS=('mycli' 'deploy' '--region' '=' 'eu'); COMP_CWORD=4; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
          ),
        ).toEqual(["eu-west-1"]);

        expect(
          runBashScript(
            `source '${file}'; COMP_LINE='mycli deploy --env=A=B'; COMP_POINT=22; COMP_WORDS=('mycli' 'deploy' '--env' '=' 'A' '=' 'B'); COMP_CWORD=6; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
          ).sort(),
        ).toEqual(["B1", "B2"]);

        expect(
          runBashScript(
            `source '${file}'; COMP_LINE='mycli pull docker.io:l'; COMP_POINT=22; COMP_WORDS=('mycli' 'pull' 'docker.io' ':' 'l'); COMP_CWORD=4; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
          ).sort(),
        ).toEqual(["latest", "lts"]);

        // 2. Default COMP_WORDBREAKS with _get_comp_words_by_ref stub
        expect(
          runBashScript(
            `_get_comp_words_by_ref() { cur='--region=eu'; prev='deploy'; words=('mycli' 'deploy' '--region=eu'); cword=2; }; source '${file}'; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
          ),
        ).toEqual(["eu-west-1"]);

        // 3. COMP_WORDBREAKS without '=' or ':' keeps full '--region=eu-west-1'
        expect(
          runBashScript(
            `COMP_WORDBREAKS=$' \t\n'; source '${file}'; COMP_WORDS=('mycli' 'deploy' '--region=eu'); COMP_CWORD=2; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
          ),
        ).toEqual(["--region=eu-west-1"]);
      });
    },
  );

  const createInlineEqApp = () =>
    createTestCli({
      name: "mycli",
      commands: [
        completions(),
        command("run [target]", {
          args: {
            target: {
              complete: ["foo-bar=baz", "foo-bar=qux", "-a=foobar"],
            },
          },
          flags: {
            env: { type: Types.Enum("A=B1", "A=B2") },
          },
          run() {},
        }),
      ],
    });

  it("anchors inline = matching so positionals with -=, post-double-dash, and multi-= flag values work cleanly", async () => {
    const app = createInlineEqApp();
    const term = createMemoryTerminal();
    await app.run(["complete", "--", "run", "foo-bar="], { terminal: term });

    expect(term.stdoutText()).toBe("foo-bar=baz\nfoo-bar=qux\n:4\n");

    term.clear();
    await app.run(["complete", "--", "run", "--", "-a=foo"], {
      terminal: term,
    });

    expect(term.stdoutText()).toBe("-a=foobar\n:4\n");

    term.clear();
    await app.run(["complete", "--", "run", "--env=A=B"], { terminal: term });

    expect(term.stdoutText()).toBe("A=B1\nA=B2\n:4\n");
  });

  it.skipIf(!hasShell("fish"))(
    "anchors inline = matching in live fish",
    async () => {
      await withTempDir("clerc-inline-eq-fish-", async (dir) => {
        const { file } = await generateScript(createInlineEqApp(), "fish", dir);

        expect(runFishComplete(file, "mycli run foo-bar=").sort()).toEqual([
          "foo-bar=baz",
          "foo-bar=qux",
        ]);
        expect(runFishComplete(file, "mycli run -- -a=foo")).toEqual([
          "-a=foobar",
        ]);
        expect(runFishComplete(file, "mycli run --env=A=B").sort()).toEqual([
          "--env=A=B1",
          "--env=A=B2",
        ]);
      });
    },
  );

  it.skipIf(!hasShell("bash"))(
    "anchors inline = matching in live bash",
    async () => {
      await withTempDir("clerc-inline-eq-bash-", async (dir) => {
        const { file } = await generateScript(createInlineEqApp(), "bash", dir);
        const run = (words: string, cword: number) =>
          runBashScript(
            `COMP_WORDBREAKS=$' \t\n'; source '${file}'; COMP_WORDS=(${words}); COMP_CWORD=${cword}; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
          );

        expect(run("'mycli' 'run' 'foo-bar='", 2).sort()).toEqual([
          "foo-bar=baz",
          "foo-bar=qux",
        ]);
        expect(run("'mycli' 'run' '--' '-a=foo'", 3)).toEqual(["-a=foobar"]);
        expect(run("'mycli' 'run' '--env=A=B'", 2).sort()).toEqual([
          "--env=A=B1",
          "--env=A=B2",
        ]);
      });
    },
  );

  const createFileMetaApp = () =>
    createTestCli({
      name: "mycli",
      commands: [
        completions(),
        command("open [file]", {
          args: { file: { complete: Complete.file("ts", "json") } },
          flags: {
            files: {
              type: String,
              multiple: true,
              delimiter: ",",
              complete: Complete.file("ts"),
            },
          },
          commands: [
            command("recent", { description: "Recent files", run() {} }),
          ],
          run() {},
        }),
      ],
    });

  function seedFileMetaWorkDir(dir: string): string {
    const workDir = join(dir, "work");
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(workDir, "app.ts"), "");
    writeFileSync(join(workDir, "data.json"), "");
    writeFileSync(join(workDir, "notes.recent"), "");

    return workDir;
  }

  it("never merges subcommands or delimiter prefixes into FilterFileExt/FilterDirs metadata", async () => {
    const app = createFileMetaApp();
    const term = createMemoryTerminal();
    await app.run(["complete", "--", "open", ""], { terminal: term });

    expect(term.stdoutText()).toBe(
      `ts\njson\n:${ShellCompDirective.FilterFileExt}\n`,
    );

    term.clear();
    await app.run(["complete", "--", "open", "app"], { terminal: term });

    expect(term.stdoutText()).toBe(
      `ts\njson\n:${ShellCompDirective.FilterFileExt}\n`,
    );

    term.clear();
    await app.run(["complete", "--", "open", "--files=a.ts,b"], {
      terminal: term,
    });

    expect(term.stdoutText()).toBe(
      `ts\n:${ShellCompDirective.FilterFileExt}\n`,
    );
  });

  it.skipIf(!hasShell("fish"))(
    "keeps FilterFileExt metadata clean in live fish with sibling subcommands",
    async () => {
      await withTempDir("clerc-file-meta-fish-", async (dir) => {
        const workDir = seedFileMetaWorkDir(dir);
        const { file } = await generateScript(createFileMetaApp(), "fish", dir);

        expect(runFishComplete(file, "mycli open ", workDir).sort()).toEqual([
          "app.ts",
          "data.json",
        ]);
      });
    },
  );

  it.skipIf(!hasShell("bash"))(
    "keeps FilterFileExt metadata clean in live bash with sibling subcommands",
    async () => {
      await withTempDir("clerc-file-meta-bash-", async (dir) => {
        const workDir = seedFileMetaWorkDir(dir);
        const { file } = await generateScript(createFileMetaApp(), "bash", dir);
        const out = runBashScript(
          `source '${file}'; COMP_WORDS=('mycli' 'open' ''); COMP_CWORD=2; __mycli_complete; printf '%s\n' "\${COMPREPLY[@]}"`,
          workDir,
        );

        expect(out.sort()).toEqual(["app.ts", "data.json"]);
      });
    },
  );

  it.skipIf(!hasShell("fish"))(
    "handles Fish NoSpace directive on a single candidate with description",
    async () => {
      await withTempDir("clerc-fish-nospace-", async (dir) => {
        const app = createTestCli({
          name: "mycli",
          commands: [
            completions(),
            command("open [target]", {
              complete: Complete.list(
                [
                  { value: "alpha", description: "First item" },
                  { value: "beta", description: "Second item" },
                ],
                { noSpace: true },
              ),
              run() {},
            }),
          ],
        });
        const { file } = await generateScript(app, "fish", dir);

        expect(runFishComplete(file, "mycli open a")).toEqual([
          "alpha",
          "alpha.",
        ]);
      });
    },
  );

  it("generates guarded PowerShell scripts for OutputEncoding, legacy empty args, multi-dot extensions, and directives", async () => {
    const app = createTestCli({
      name: "mycli",
      commands: [
        completions(),
        command("pack [archive]", {
          args: { archive: { complete: Complete.file("tar.gz") } },
          flags: { target: { type: String, complete: () => ["linux"] } },
          run() {},
        }),
      ],
    });

    const term = createMemoryTerminal();
    await app.run(["completions", "powershell"], { terminal: term });
    const script = term.stdoutText();

    expect(script).not.toMatch(/^\[Console\]::OutputEncoding =/m);
    expect(script).toContain("$prevOutEnc = [Console]::OutputEncoding");
    expect(script).toContain("$legacyEmpty =");
    expect(script).toContain("-cmatch '^:(\\d+)$'");
    expect(script).toContain(
      "$entry.Name.EndsWith($ext, [System.StringComparison]::OrdinalIgnoreCase)",
    );
  });

  it("preserves CRLF RC files, protects user lines from orphan markers, and handles HOME='' and Windows PowerShell 5.1 paths", async () => {
    await withTempDir("clerc-install-edge-", async (dir) => {
      const app = createTestCli({ name: "acme", commands: [completions()] });

      // 1. CRLF idempotency and uninstall
      const crlfHome = join(dir, "crlf");
      mkdirSync(crlfHome, { recursive: true });
      const crlfEnv = { HOME: crlfHome, XDG_DATA_HOME: join(crlfHome, "data") };
      const crlfPlan = resolveInstallPlan("bash", "acme", { env: crlfEnv });
      writeFileSync(
        crlfPlan.rcPath!,
        "export FOO=1\r\nalias ll='ls -la'\r\n",
        "utf8",
      );

      const crlfTerm = createMemoryTerminal({ env: crlfEnv });
      const first = await app.run(["completions", "install", "bash"], {
        terminal: crlfTerm,
      });

      expect(first.ok).toBeTruthy();
      expect(crlfTerm.stdoutText()).toContain("updated:");

      const afterFirst = readFileSync(crlfPlan.rcPath!, "utf8");

      expect(afterFirst).toContain("# >>> acme completions >>>\r\n");
      expect(afterFirst).not.toMatch(/[^\r]\n/);

      crlfTerm.clear();
      const second = await app.run(["completions", "install", "bash"], {
        terminal: crlfTerm,
      });

      expect(second.ok).toBeTruthy();
      expect(crlfTerm.stdoutText()).not.toContain("updated:");
      expect(readFileSync(crlfPlan.rcPath!, "utf8")).toBe(afterFirst);

      crlfTerm.clear();
      const removed = await app.run(["completions", "uninstall", "bash"], {
        terminal: crlfTerm,
      });

      expect(removed.ok).toBeTruthy();
      expect(crlfTerm.stdoutText()).toContain("updated:");
      expect(readFileSync(crlfPlan.rcPath!, "utf8")).toBe(
        "export FOO=1\r\nalias ll='ls -la'\r\n",
      );

      // 2. Orphan markerStart above custom user config must never delete user lines
      const orphanHome = join(dir, "orphan");
      mkdirSync(orphanHome, { recursive: true });
      const orphanEnv = {
        HOME: orphanHome,
        XDG_DATA_HOME: join(orphanHome, "data"),
      };
      const orphanPlan = resolveInstallPlan("bash", "acme", { env: orphanEnv });
      writeFileSync(
        orphanPlan.rcPath!,
        [
          "# >>> acme completions >>>",
          '[ -f "/stale" ] && . "/stale"',
          "export USER_SECRET=keep_me",
          "alias custom='echo ok'",
          "",
        ].join("\n"),
        "utf8",
      );

      const orphanTerm = createMemoryTerminal({ env: orphanEnv });
      await app.run(["completions", "install", "bash"], {
        terminal: orphanTerm,
      });
      orphanTerm.clear();
      await app.run(["completions", "install", "bash"], {
        terminal: orphanTerm,
      });

      expect(orphanTerm.stdoutText()).not.toContain("updated:");

      const afterOrphanInstall = readFileSync(orphanPlan.rcPath!, "utf8");

      expect(afterOrphanInstall).toContain("export USER_SECRET=keep_me");
      expect(afterOrphanInstall).toContain("alias custom='echo ok'");

      await app.run(["completions", "uninstall", "bash"], {
        terminal: orphanTerm,
      });
      const afterOrphanUninstall = readFileSync(orphanPlan.rcPath!, "utf8");

      expect(afterOrphanUninstall).toContain("export USER_SECRET=keep_me");
      expect(afterOrphanUninstall).toContain("alias custom='echo ok'");

      // 3. HOME="" falls back to USERPROFILE instead of producing relative paths
      const fallbackPlan = resolveInstallPlan("bash", "acme", {
        env: { HOME: "", USERPROFILE: join(dir, "winhome") },
      });

      expect(fallbackPlan.rcPath).toContain(join(dir, "winhome"));

      // 4. Windows PowerShell 5.1 vs PowerShell 7+ profile path fallback
      const origPlatform = process.platform;
      Object.defineProperty(process, "platform", {
        value: "win32",
        configurable: true,
      });
      try {
        const winPs51 = resolveInstallPlan("powershell", "acme", {
          env: {
            HOME: "",
            USERPROFILE: join(dir, "winuser"),
            PSModulePath:
              "C:\\Users\\me\\Documents\\WindowsPowerShell\\Modules;C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules",
          },
        });

        expect(winPs51.rcPath).toBe(
          join(
            dir,
            "winuser",
            "Documents",
            "WindowsPowerShell",
            "Microsoft.PowerShell_profile.ps1",
          ),
        );

        const winPwsh = resolveInstallPlan("powershell", "acme", {
          env: {
            HOME: "",
            USERPROFILE: join(dir, "winuser"),
            PSModulePath:
              "C:\\Users\\me\\Documents\\PowerShell\\Modules;C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules",
          },
        });

        expect(winPwsh.rcPath).toBe(
          join(
            dir,
            "winuser",
            "Documents",
            "PowerShell",
            "Microsoft.PowerShell_profile.ps1",
          ),
        );
      } finally {
        Object.defineProperty(process, "platform", {
          value: origPlatform,
          configurable: true,
        });
      }
    });
  });
});
