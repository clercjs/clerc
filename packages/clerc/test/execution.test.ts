import { createMemoryTerminal, createTestBaseCli } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import {
  ClercError,
  ConstraintError,
  IMPLICIT_FLAG_VALUE,
  InvalidSchemaError,
  MissingFlagValueError,
  MissingRequiredArgumentError,
  MissingRequiredFlagError,
  NoCommandError,
  Types,
  UnexpectedArgumentError,
  UnknownCommandError,
  UnknownFlagError,
  ValidationError,
  cli,
  command,
  exclusive,
  getCommandFlags,
  middleware,
  oneOf,
  together,
  verbosity,
} from "../src";

describe("Clerc execution pipeline", () => {
  it("supports route-style args, variadic, double-dash, and flags", async () => {
    let result: any;
    const terminal = createMemoryTerminal();

    const app = createTestBaseCli({
      commands: [
        command("copy <src> [dest] -- [extra...]", {
          flags: {
            force: { type: Boolean, short: "f" },
            retries: { type: Number, short: "r", default: 3 },
          },
          run(ctx) {
            result = { args: ctx.args, flags: ctx.flags };
          },
        }),
      ],
    });

    await app.run(
      ["copy", "a.txt", "b.txt", "-f", "--retries", "5", "--", "x", "y"],
      { terminal },
    );

    expect(result).toEqual({
      args: { src: "a.txt", dest: "b.txt", extra: ["x", "y"] },
      flags: { force: true, retries: 5 },
    });
  });

  it("respects --no-<flag> negation when boolean flag defaults to true", async () => {
    let captured: boolean | undefined;
    const terminal = createMemoryTerminal();

    const app = createTestBaseCli({
      commands: [
        command("build", {
          flags: { cache: { type: Boolean, default: true } },
          run(ctx) {
            captured = ctx.flags.cache;
          },
        }),
      ],
    });

    await app.run(["build"], { terminal });

    expect(captured).toBeTruthy();

    await app.run(["build", "--no-cache"], { terminal });

    expect(captured).toBeFalsy();
  });

  it("validates Number arguments with ValidationError on NaN", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestBaseCli({
      commands: [
        command("wait <seconds>", {
          args: { seconds: Number },
          run() {},
        }),
      ],
    });

    await expect(
      app.run(["wait", "abc"], { terminal, throwOnError: true }),
    ).rejects.toThrow(ValidationError);
  });

  it("resolves env fallbacks for flags and skips missing required error when env is set", async () => {
    let captured: any;
    const terminal = createMemoryTerminal({
      env: { API_TOKEN: "secret-123", PORT: "4000", ENABLE_CACHE: "true" },
    });

    const app = createTestBaseCli({
      commands: [
        command("serve", {
          flags: {
            token: { type: String, required: true, env: "API_TOKEN" },
            port: { type: Number, env: "PORT", default: 3000 },
            cache: { type: Boolean, env: "ENABLE_CACHE" },
          },
          run(ctx) {
            captured = ctx.flags;
          },
        }),
      ],
    });

    await app.run(["serve"], { terminal });

    expect(captured).toEqual({
      token: "secret-123",
      port: 4000,
      cache: true,
    });
  });

  it("enforces required flags, declarative flag combinators, custom check (args + flags), and validates Number", async () => {
    const terminal = createMemoryTerminal();
    let middlewareRan = false;

    const app = createTestBaseCli({
      help: true,
      flags: exclusive({ json: Boolean }, { yaml: Boolean }),
      use: [
        middleware(async (_ctx, next) => {
          middlewareRan = true;
          await next();
        }),
      ],
      commands: [
        command("deploy [env]", {
          flags: [
            {
              token: { type: String, required: true, env: "DEPLOY_TOKEN" },
              port: { type: Number },
              all: Boolean,
              sudo: Boolean,
            },
            together({
              tlsKey: { type: String, required: true },
              tlsCert: { type: String, required: true },
            }),
          ],
          check: [
            ({ provided }) => {
              const hasEnv = provided.args.has("env");
              const hasAll = provided.flags.has("all");
              if (hasEnv === hasAll) {
                return "exactly one of '[env]' or '--all' must be provided";
              }
            },
            ({ flags }) => {
              if (
                flags.port !== undefined &&
                flags.port < 1024 &&
                !flags.sudo
              ) {
                return "ports below 1024 require --sudo";
              }
            },
          ],
          run() {},
        }),
      ],
    });

    await expect(
      app.run(["deploy", "prod"], { terminal, throwOnError: true }),
    ).rejects.toThrow(MissingRequiredFlagError);

    await expect(
      app.run(["deploy", "prod", "--token", "ok", "--port", "not-a-num"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    // Global exclusive combinator: --json vs --yaml
    const conflictRes = await app.run(
      ["deploy", "prod", "--token", "ok", "--json", "--yaml"],
      { terminal },
    );

    expect(conflictRes.ok).toBeFalsy();
    expect(conflictRes.error).toBeInstanceOf(ConstraintError);
    expect((conflictRes.error as ConstraintError).code).toBe("ERR_CONSTRAINT");

    // Cross arg + flag check: missing both & providing both
    await expect(
      app.run(["deploy", "--token", "ok"], { terminal, throwOnError: true }),
    ).rejects.toThrow(ConstraintError);

    await expect(
      app.run(["deploy", "prod", "--all", "--token", "ok"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ConstraintError);

    // Together combinator: partial pair fails, omitting both succeeds!
    await expect(
      app.run(["deploy", "prod", "--token", "ok", "--tls-key", "k.pem"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ConstraintError);

    // Custom check runs BEFORE middleware and attaches usage on failure
    const customFailTerm = createMemoryTerminal();
    const customFail = await app.run(
      ["deploy", "prod", "--token", "ok", "--port", "80"],
      { terminal: customFailTerm },
    );

    expect(customFail.ok).toBeFalsy();
    expect(customFail.exitCode).toBe(2);
    expect(middlewareRan).toBeFalsy();
    expect(customFailTerm.stderrText()).toMatchInlineSnapshot(`
      "error ports below 1024 require --sudo

      usage test deploy [options] [env]

            For more information, try 'test deploy --help'.
      "
    `);

    // Help renders inline constraint tags on options and never runs checks
    const helpTerm = createMemoryTerminal();
    const helpRes = await app.run(["deploy", "--help"], { terminal: helpTerm });

    expect(helpRes.ok).toBeTruthy();
    expect(helpTerm.stdoutText()).toMatchInlineSnapshot(`
      "test deploy v1.0.0

      Usage:
        test deploy [options] [env]

      Arguments:
        [env]

      Options:
            --token <string>      [required] [env: DEPLOY_TOKEN]
            --port <number>
            --all
            --sudo
            --tls-key <string>    [with: --tls-cert]
            --tls-cert <string>   [with: --tls-key]

      Global Options:
            --json                [conflicts: --yaml]
            --yaml                [conflicts: --json]
        -h, --help                Show help
      "
    `);

    // Valid invocation passes all checks and reaches middleware
    const okRes = await app.run(
      [
        "deploy",
        "--all",
        "--token",
        "ok",
        "--tls-key",
        "k.pem",
        "--tls-cert",
        "c.pem",
        "--port",
        "80",
        "--sudo",
      ],
      { terminal },
    );

    expect(okRes.ok).toBeTruthy();
    expect(middlewareRan).toBeTruthy();

    // Invalid constraint (e.g. single flag in together) fails upfront during buildModel()
    const invalidConstraintCli = createTestBaseCli({
      commands: [
        command("deploy", {
          flags: together({ onlyOne: String }),
          run() {},
        }),
      ],
    });

    expect(() => invalidConstraintCli.buildModel()).toThrow(InvalidSchemaError);
  });

  it("supports async handlers including dynamic lazy loading", async () => {
    let ran = false;
    const terminal = createMemoryTerminal();
    const loadHeavy = async () => ({
      default: async (ctx: {
        terminal: { stdout: { writeLine: (msg: string) => void } };
      }) => {
        ran = true;
        ctx.terminal.stdout.writeLine("loaded");
      },
    });

    const app = createTestBaseCli({
      commands: [
        command("heavy", {
          async run(ctx) {
            const mod = await loadHeavy();
            await mod.default(ctx);
          },
        }),
      ],
    });

    const res = await app.run(["heavy"], { terminal });

    expect(res.ok).toBeTruthy();
    expect(ran).toBeTruthy();
    expect(terminal.stdoutText()).toBe("loaded\n");
  });

  it("emits deprecation warnings for deprecated commands and flags", async () => {
    const terminal = createMemoryTerminal();

    const app = createTestBaseCli({
      commands: [
        command("old", {
          deprecated: "use new instead",
          flags: { legacy: { type: Boolean, deprecated: true } },
          run() {},
        }),
      ],
    });

    await app.run(["old", "--legacy"], { terminal });

    expect(terminal.stderrText()).toMatchInlineSnapshot(`
      " warn Command 'old' is deprecated: use new instead
       warn Option '--legacy' is deprecated
      "
    `);

    terminal.clear();
    const rootCli = createTestBaseCli({
      name: "legacy-cli",
      deprecated: "use modern-cli instead",
      run() {},
    });
    await rootCli.run([], { terminal });

    expect(terminal.stderrText()).toMatchInlineSnapshot(
      `
      " warn Command 'legacy-cli' is deprecated: use modern-cli instead
      "
    `,
    );
  });

  it("runs onion middleware in order and is purely re-entrant", async () => {
    const events: string[] = [];
    const terminal = createMemoryTerminal();

    const app = createTestBaseCli({
      use: [
        middleware(async (ctx, next) => {
          events.push(`before:${ctx.calledAs}`);
          await next();
          events.push(`after:${ctx.calledAs}`);
        }),
      ],
      commands: [
        command("a", {
          run() {
            events.push("run:a");
          },
        }),
        command("b", {
          run() {
            events.push("run:b");
          },
        }),
      ],
    });

    await app.run(["a"], { terminal });
    await app.run(["b"], { terminal });

    expect(events).toEqual([
      "before:a",
      "run:a",
      "after:a",
      "before:b",
      "run:b",
      "after:b",
    ]);
  });

  it("throws NoCommandError, UnknownCommandError, and MissingRequiredArgumentError when throwOnError is true", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestBaseCli({
      commands: [command("greet <name>", { run() {} })],
    });

    await expect(app.run([], { terminal, throwOnError: true })).rejects.toThrow(
      NoCommandError,
    );
    await expect(
      app.run(["nope"], { terminal, throwOnError: true }),
    ).rejects.toThrow(UnknownCommandError);
    await expect(
      app.run(["greet"], { terminal, throwOnError: true }),
    ).rejects.toThrow(MissingRequiredArgumentError);
  });

  it("rejects missing flag values, invalid boolean literals, root unknown flags, and unexpected arguments", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestBaseCli({
      flags: {
        config: { type: String, short: "c" },
        verbose: { type: Types.Counter, short: "v" },
      },
      commands: [
        command("deploy <env>", {
          flags: {
            dryRun: { type: Boolean, short: "n" },
            port: { type: Number, short: "p" },
          },
          run() {},
        }),
      ],
    });

    await expect(
      app.run(["deploy", "prod", "-c", "-n"], { terminal, throwOnError: true }),
    ).rejects.toThrow(MissingFlagValueError);
    await expect(
      app.run(["deploy", "prod", "-c", "--", "rest"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(MissingFlagValueError);

    await expect(
      app.run(["deploy", "prod", "--dry-run=banana"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["deploy", "prod", "extra"], { terminal, throwOnError: true }),
    ).rejects.toThrow(UnexpectedArgumentError);

    const okRes = await app.run(["deploy", "--verbose", "prod", "-p=8080"], {
      terminal,
    });

    expect(okRes.ok).toBeTruthy();

    const rootCli = createTestBaseCli({
      help: true,
      flags: { config: { type: String, short: "c" } },
      commands: [command("deploy", { run() {} })],
    });

    await expect(
      rootCli.run(["--conifg", "x"], { terminal, throwOnError: true }),
    ).rejects.toThrow(UnknownFlagError);
  });

  it("supports stopParsing presets and stateless predicates for wrapper commands", async () => {
    const runs: any[] = [];
    const terminal = createMemoryTerminal();
    const app = createTestBaseCli({
      commands: [
        command("exec <cmd> [args...]", {
          stopParsing: "first-positional",
          flags: { quiet: { type: Boolean, short: "q" } },
          run(ctx) {
            runs.push({ cmd: "exec", quiet: ctx.flags.quiet, args: ctx.args });
          },
        }),
        command("dev [args...]", {
          stopParsing: "unknown-flag",
          flags: { config: String },
          run(ctx) {
            runs.push({ cmd: "dev", config: ctx.flags.config, args: ctx.args });
          },
        }),
        command("run <env> <script> [args...]", {
          stopParsing: (token) =>
            token.kind === "positional" && token.positionalCount === 1,
          flags: { verbose: Boolean },
          run(ctx) {
            runs.push({
              cmd: "run",
              verbose: ctx.flags.verbose,
              args: ctx.args,
            });
          },
        }),
      ],
    });

    await app.run(["exec", "-q", "git", "--status", "-s"], { terminal });
    await app.run(["dev", "--config", "a.ts", "--port", "3000", "--open"], {
      terminal,
    });
    await app.run(["run", "prod", "--verbose", "app.ts", "--port", "3000"], {
      terminal,
    });
    await app.run(["run", "dev", "index.ts", "--watch"], { terminal });

    expect(runs).toEqual([
      {
        cmd: "exec",
        quiet: true,
        args: { cmd: "git", args: ["--status", "-s"] },
      },
      {
        cmd: "dev",
        config: "a.ts",
        args: { args: ["--port", "3000", "--open"] },
      },
      {
        cmd: "run",
        verbose: true,
        args: { env: "prod", script: "app.ts", args: ["--port", "3000"] },
      },
      {
        cmd: "run",
        verbose: false,
        args: { env: "dev", script: "index.ts", args: ["--watch"] },
      },
    ]);
  });

  it("supports flag aliases, array delimiter, optional-value implicitValue, arg default/env, and dash-value hints", async () => {
    let captured: any;
    const terminal = createMemoryTerminal({
      env: { DEPLOY_TOKEN: "env-tok", DEPLOY_TAGS: "a;b" },
    });

    const app = createTestBaseCli({
      help: true,
      commands: [
        command("deploy <token> [region] [files...]", {
          args: {
            token: { description: "Auth token", env: "DEPLOY_TOKEN" },
            region: { description: "Target region", default: "us-east-1" },
            files: { description: "Entry files", default: () => ["index.ts"] },
          },
          flags: {
            output: { type: String, short: "o", aliases: ["out", "outFile"] },
            tags: {
              type: String,
              multiple: true,
              delimiter: ",",
              env: "DEPLOY_TAGS",
            },
            nums: { type: Number, multiple: true, delimiter: "," },
            inspect: { type: Number, short: "I", implicitValue: 9229 },
            color: {
              type: String,
              default: "auto",
              implicitValue: "always",
            },
            pattern: { type: String },
          },
          run(ctx) {
            captured = { args: ctx.args, flags: ctx.flags };
          },
        }),
      ],
    });

    await app.run(
      [
        "deploy",
        "--out-file",
        "bundle.js",
        "--tags",
        "v1,v2",
        "--tags=v3",
        "--nums=1,2,3",
        "--inspect",
        "--color",
      ],
      { terminal },
    );

    expect(captured).toEqual({
      args: { token: "env-tok", region: "us-east-1", files: ["index.ts"] },
      flags: {
        output: "bundle.js",
        tags: ["v1", "v2", "v3"],
        nums: [1, 2, 3],
        inspect: 9229,
        color: "always",
        pattern: undefined,
      },
    });

    await app.run(
      [
        "deploy",
        "cli-tok",
        "eu-west-1",
        "a.ts",
        "--inspect=9230",
        "--color=never",
      ],
      { terminal },
    );

    expect(captured).toEqual({
      args: { token: "cli-tok", region: "eu-west-1", files: ["a.ts"] },
      flags: {
        output: undefined,
        tags: ["a;b"],
        nums: [],
        inspect: 9230,
        color: "never",
        pattern: undefined,
      },
    });

    const dashValRes = await app.run(["deploy", "tok", "--pattern", "-foo"], {
      terminal,
    });

    expect(dashValRes.ok).toBeFalsy();
    expect(dashValRes.error).toBeInstanceOf(MissingFlagValueError);
    expect((dashValRes.error as MissingFlagValueError).hints).toEqual([
      "if '-foo' is intended as the value, pass it as '--pattern=-foo'",
    ]);

    const helpTerm = createMemoryTerminal();
    await app.run(["deploy", "--help"], { terminal: helpTerm });

    expect(helpTerm.stdoutText()).toMatchInlineSnapshot(`
      "test deploy v1.0.0

      Usage:
        test deploy [options] <token> [region] [files...]

      Arguments:
        <token>                          Auth token  [env: DEPLOY_TOKEN]
        [region]                         Target region  [default: us-east-1]
        [files...]                       Entry files

      Options:
        -o, --output, --out, --out-file <string>
            --tags <string...>           [env: DEPLOY_TAGS]
            --nums <number...>
        -I, --inspect[=<number>]
            --color[=<string>]           [default: auto]
            --pattern <string>

      Global Options:
        -h, --help                       Show help
      "
    `);

    const badDelimiterCli = createTestBaseCli({
      commands: [
        command("bad", {
          flags: { port: { type: String, delimiter: "," } },
          run() {},
        }),
      ],
    });

    await expect(
      badDelimiterCli.run(["bad"], { terminal, throwOnError: true }),
    ).rejects.toThrow(InvalidSchemaError);

    const badImplicitCli = createTestBaseCli({
      commands: [
        command("bad", {
          flags: { flag: { type: Boolean, implicitValue: true } },
          run() {},
        }),
      ],
    });

    await expect(
      badImplicitCli.run(["bad"], { terminal, throwOnError: true }),
    ).rejects.toThrow(InvalidSchemaError);

    const badArgDefaultCli = createTestBaseCli({
      commands: [
        command("bad <req>", {
          args: { req: { default: "x" } },
          run() {},
        }),
      ],
    });

    await expect(
      badArgDefaultCli.run(["bad"], { terminal, throwOnError: true }),
    ).rejects.toThrow(InvalidSchemaError);

    const unknownArgKeyCli = createTestBaseCli({
      commands: [
        command("bad <entry>", {
          args: { typo: String } as any,
          run() {},
        }),
      ],
    });

    expect(() => unknownArgKeyCli.buildModel()).toThrow(InvalidSchemaError);

    const zeroArgUnknownKeyCli = createTestBaseCli({
      commands: [
        command("bad", {
          args: { typo: String } as any,
          run() {},
        }),
      ],
    });

    expect(() => zeroArgUnknownKeyCli.buildModel()).toThrow(InvalidSchemaError);

    const dupDdArgCli = createTestBaseCli({
      commands: [command("bad <x> -- <x>", { run() {} })],
    });

    expect(() => dupDdArgCli.buildModel()).toThrow(InvalidSchemaError);

    let seenDefaultTags: string[] = [];
    const arrayDefaultCli = createTestBaseCli({
      commands: [
        command("tag", {
          flags: {
            tags: { type: String, multiple: true, default: ["latest"] },
          },
          run(ctx) {
            ctx.flags.tags.push("mutated");
            seenDefaultTags = ctx.flags.tags;
          },
        }),
      ],
    });
    await arrayDefaultCli.run(["tag"], { terminal });
    await arrayDefaultCli.run(["tag"], { terminal });

    expect(seenDefaultTags).toEqual(["latest", "mutated"]);

    const aliasTypoRes = await app.run(
      ["deploy", "tok", "--out-flie", "a.js"],
      { terminal },
    );

    expect(aliasTypoRes.ok).toBeFalsy();
    expect((aliasTypoRes.error as UnknownFlagError).hints).toEqual([
      "a similar option exists: '--out-file'",
    ]);
  });

  it("validates counter env, keeps ctx.flags clean on parse error, compiles subcommands upfront, and avoids -h collision", async () => {
    const badEnvTerm = createMemoryTerminal({ env: { VERBOSE: "banana" } });
    const envCli = createTestBaseCli({
      commands: [
        command("ping", {
          flags: { verbose: { type: Types.Counter, env: "VERBOSE" } },
          run() {},
        }),
      ],
    });

    await expect(
      envCli.run(["ping"], { terminal: badEnvTerm, throwOnError: true }),
    ).rejects.toThrow(ValidationError);

    let errorFlags: Record<string, unknown> | undefined;
    const errCli = createTestBaseCli({
      onError(_err, ctx) {
        errorFlags = { ...ctx.flags };

        return true;
      },
      commands: [
        command("serve <entry>", {
          flags: {
            port: { type: Number },
            inspect: { type: Number, implicitValue: 9229 },
          },
          run() {},
        }),
      ],
    });

    await errCli.run(["serve", "--port", "8080", "--inspect", "--unknown"], {
      terminal: createMemoryTerminal(),
    });

    expect(errorFlags).toEqual({});

    await errCli.run(["serve", "--port", "8080", "--inspect"], {
      terminal: createMemoryTerminal(),
    });

    expect(errorFlags).toEqual({ port: 8080, inspect: 9229 });

    const brokenSubCli = createTestBaseCli({
      commands: [
        command("ok", { run() {} }),
        command("unused", {
          flags: { bad: { type: String, delimiter: "," } },
          run() {},
        }),
      ],
    });

    expect(() => brokenSubCli.buildModel()).toThrow(InvalidSchemaError);

    let hostObserved: string | undefined;
    const hostTerm = createMemoryTerminal();
    const hostCli = createTestBaseCli({
      help: true,
      commands: [
        command("connect", {
          flags: { host: { type: String, short: "h", description: "DB host" } },
          run(ctx) {
            hostObserved = ctx.flags.host;
          },
        }),
      ],
    });

    await hostCli.run(["connect", "-h", "db.local"], { terminal: hostTerm });

    expect(hostObserved).toBe("db.local");

    await hostCli.run(["connect", "--help"], { terminal: hostTerm });

    expect(hostTerm.stdoutText()).toMatchInlineSnapshot(`
      "test connect v1.0.0

      Usage:
        test connect [options]

      Options:
        -h, --host <string>   DB host

      Global Options:
            --help            Show help
      "
    `);

    let rawSnapshot:
      | {
          readonly argv: readonly string[];
          readonly unknown: Record<string, unknown>;
          readonly doubleDash: readonly string[];
        }
      | undefined;
    const rawCli = createTestBaseCli({
      strictFlags: false,
      commands: [
        command("run <script> --", {
          run(ctx) {
            rawSnapshot = {
              argv: ctx.raw.argv,
              unknown: ctx.raw.unknown,
              doubleDash: ctx.raw.doubleDash,
            };
          },
        }),
      ],
    });

    const rawRes = await rawCli.run(
      ["run", "test", "--extra=1", "--", "--watch", "--bail"],
      { terminal: createMemoryTerminal() },
    );

    expect(rawRes.ok).toBeTruthy();
    expect(rawSnapshot).toEqual({
      argv: ["run", "test", "--extra=1", "--", "--watch", "--bail"],
      unknown: { extra: "1" },
      doubleDash: ["--watch", "--bail"],
    });
  });

  it("supports domain ClercError defaults, controlled ctx.exit(), and terminal stdin", async () => {
    const events: string[] = [];
    const terminal = createMemoryTerminal({ stdin: "hello from pipe\n" });

    const app = createTestBaseCli({
      help: true,
      use: [
        middleware(async (ctx, next) => {
          try {
            await next();
          } finally {
            events.push(`finally:${ctx.calledAs}`);
          }
        }),
      ],
      onError(err, ctx) {
        events.push(`onError:${(err as Error).message}`);
        if (err instanceof Error && err.message === "override-exit") {
          ctx.exit(4);
        }
      },
      commands: [
        command("auth", {
          run() {
            throw new ClercError("not logged in", {
              code: "ERR_AUTH",
              detail: "Run login first",
            });
          },
        }),
        command("simple-fail", {
          run() {
            throw new ClercError("deployment aborted");
          },
        }),
        command("check", {
          flags: { ok: Boolean },
          run(ctx) {
            if (ctx.flags.ok) {
              ctx.exit(0);
            }
            ctx.log.warn("formatting differs");
            ctx.exit(3);
          },
        }),
        command("override", {
          run() {
            throw new Error("override-exit");
          },
        }),
        command("pipe", {
          async run(ctx) {
            const input = await ctx.terminal.readStdin();
            ctx.terminal.stdout.writeLine(
              `tty=${String(ctx.terminal.isInputTTY)}:${input.trim()}`,
            );
          },
        }),
      ],
    });

    const authRes = await app.run(["auth"], { terminal });

    expect(authRes.ok).toBeFalsy();
    expect(authRes.exitCode).toBe(1);
    expect((authRes.error as ClercError).code).toBe("ERR_AUTH");
    expect(terminal.stderrText()).toMatchInlineSnapshot(`
      "error not logged in
            Run login first
      "
    `);

    terminal.clear();
    const simpleRes = await app.run(["simple-fail"], { terminal });

    expect(simpleRes.ok).toBeFalsy();
    expect(simpleRes.exitCode).toBe(1);
    expect((simpleRes.error as ClercError).code).toBe("ERR_CLI");
    expect(terminal.stderrText()).toBe("error deployment aborted\n");

    events.length = 0;
    terminal.clear();
    const exitRes = await app.run(["check"], {
      terminal,
      throwOnError: true,
    });

    expect(exitRes).toEqual({ ok: false, exitCode: 3 });
    expect(events).toEqual(["finally:check"]);
    expect(terminal.stderrText()).toBe(" warn formatting differs\n");

    events.length = 0;
    const zeroRes = await app.run(["check", "--ok"], {
      terminal,
      throwOnError: true,
    });

    expect(zeroRes).toEqual({ ok: true, exitCode: 0 });
    expect(events).toEqual(["finally:check"]);

    events.length = 0;
    terminal.clear();
    const overrideRes = await app.run(["override"], {
      terminal,
      throwOnError: true,
    });

    expect(overrideRes).toEqual({ ok: false, exitCode: 4 });
    expect(events).toEqual(["finally:override", "onError:override-exit"]);
    expect(terminal.stderrText()).toBe("");

    terminal.clear();
    const pipeRes = await app.run(["pipe"], { terminal });

    expect(pipeRes.ok).toBeTruthy();
    expect(terminal.stdoutText()).toBe("tty=false:hello from pipe\n");

    const defaultTerm = createMemoryTerminal();

    expect(defaultTerm.isTTY).toBeFalsy();
    expect(defaultTerm.isInputTTY).toBeFalsy();
    await expect(defaultTerm.readStdin()).resolves.toBe("");

    const ttyTerm = createMemoryTerminal({ isTTY: true });

    expect(ttyTerm.isTTY).toBeTruthy();
    expect(ttyTerm.isInputTTY).toBeTruthy();
    await expect(ttyTerm.readStdin()).resolves.toBe("");
  });

  it("runs middleware.resolve() in priority order (CLI > env > resolve hooks > default) with schema validation", async () => {
    const trace: string[] = [];
    let captured: any;
    let resolveCalled = 0;

    const configLayer = middleware({
      flags: { config: { type: String, short: "c" } },
      async resolve(ctx) {
        resolveCalled += 1;
        trace.push(`config:${ctx.flags.config ?? "default"}`);

        if (ctx.flags.config === "broken.json") {
          return { flags: { port: 99_999 } };
        }
        if (ctx.flags.config === "cancel") {
          ctx.exit(130);
        }

        // Validate candidate values via ctx.validateFlag / ctx.validateArg
        const badPort = await ctx.validateFlag("port", 99_999);
        const goodPort = await ctx.validateFlag("port", 8080);
        const badEnv = await ctx.validateArg("env", "dev");
        const goodEnv = await ctx.validateArg("env", "prod");

        expect(badPort).toMatchObject({
          ok: false,
          message: "expected an integer between 1 and 65535",
        });

        expect(goodPort).toEqual({ ok: true, value: 8080 });
        expect(badEnv.ok).toBeFalsy();
        expect(goodEnv).toEqual({ ok: true, value: "prod" });

        return {
          flags: {
            port: 8080,
            cache: false,
            tags: ["a", "b"],
            unknownKey: "ignored",
          },
          args: {
            env: "staging",
            unknownArg: "ignored",
          },
        };
      },
    });

    const fallbackLayer = middleware({
      resolve(ctx) {
        trace.push(
          `fallback:missingFlags=${ctx.missing.flags.map((f) => f.name).join(",")}:missingArgs=${ctx.missing.args.map((a) => a.name).join(",")}`,
        );

        return {
          flags: {
            port: 9000, // lower priority than configLayer
            token: "prompted-token",
          },
          args: {
            env: "prod", // lower priority than configLayer
          },
        };
      },
    });

    const app = createTestBaseCli({
      help: true,
      use: [configLayer, fallbackLayer],
      commands: [
        command("deploy <env>", {
          args: {
            env: Types.Enum("staging", "prod"),
          },
          flags: {
            token: { type: String, required: true, env: "DEPLOY_TOKEN" },
            port: {
              type: Types.Integer({ min: 1, max: 65_535 }),
              default: 3000,
              env: "PORT",
            },
            cache: { type: Boolean, default: true },
            tags: { type: String, multiple: true, unique: true },
          },
          run(ctx) {
            captured = { args: ctx.args, flags: ctx.flags };
          },
        }),
      ],
    });

    // --help and unknown flags never trigger resolve()
    const helpTerm = createMemoryTerminal();
    await app.run(["deploy", "--help"], { terminal: helpTerm });
    await app.run(["deploy", "--nope"], { terminal: helpTerm });

    expect(resolveCalled).toBe(0);

    // Config fills env/port/cache/tags; fallback only sees token missing and cannot override config
    const term1 = createMemoryTerminal();
    const res1 = await app.run(["deploy"], { terminal: term1 });

    expect(res1.ok).toBeTruthy();
    expect(trace).toEqual([
      "config:default",
      "fallback:missingFlags=token:missingArgs=",
    ]);
    expect(captured).toEqual({
      args: { env: "staging" },
      flags: {
        config: undefined,
        token: "prompted-token",
        port: 8080,
        cache: false,
        tags: ["a", "b"],
      },
    });

    // CLI & env override resolve hooks
    trace.length = 0;
    const term2 = createMemoryTerminal({ env: { DEPLOY_TOKEN: "env-tok" } });
    const res2 = await app.run(
      ["deploy", "prod", "--port", "4000", "--cache"],
      { terminal: term2 },
    );

    expect(res2.ok).toBeTruthy();
    expect(trace).toEqual([
      "config:default",
      "fallback:missingFlags=:missingArgs=",
    ]);
    expect(captured).toEqual({
      args: { env: "prod" },
      flags: {
        config: undefined,
        token: "env-tok",
        port: 4000,
        cache: true,
        tags: ["a", "b"],
      },
    });

    // Invalid native value returned by resolve() fails with ValidationError
    await expect(
      app.run(["deploy", "-c", "broken.json"], {
        terminal: term1,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    // ctx.exit(130) inside resolve() exits cleanly with code 130
    const cancelRes = await app.run(["deploy", "-c", "cancel"], {
      terminal: term1,
    });

    expect(cancelRes).toEqual({ ok: false, exitCode: 130 });
  });

  it("validates builtin = values, rejects invalid short clusters, supports inheritGlobalFlags: false, preserves LIFO onError, and inherits ctx.run options", async () => {
    const term = createMemoryTerminal();
    let seenLogLevel = "";
    const app = cli({
      name: "acme",
      version: "1.0.0",
      use: [verbosity()],
      commands: [
        command("ok", {
          flags: {
            host: String,
            bool: { type: Boolean, short: "b" },
            foo: { type: Boolean, short: "f" },
            all: { type: Boolean, short: "a" },
          },
          run(ctx) {
            seenLogLevel = ctx.log.level;
          },
        }),
      ],
    });

    for (const argv of [
      ["--help=abc"],
      ["--version=bad"],
      ["--version=bad", "ok"],
      ["ok", "--quiet=bad"],
      ["ok", "--verbose=bad"],
    ]) {
      const res = await app.run(argv, { terminal: term });

      expect(res.ok).toBeFalsy();
      expect(res.exitCode).toBe(2);
      expect(res.error).toBeInstanceOf(ValidationError);
    }

    // --verbose=2 is a valid counter assignment and enables debug logging
    const verboseRes = await app.run(["ok", "--verbose=2"], { terminal: term });

    expect(verboseRes.ok).toBeTruthy();
    expect(seenLogLevel).toBe("debug");

    // -host does not short-circuit into help and suggests --host
    term.clear();
    const clusterRes = await app.run(["ok", "-host"], { terminal: term });

    expect(clusterRes.ok).toBeFalsy();
    expect(clusterRes.exitCode).toBe(2);
    expect(clusterRes.error).toBeInstanceOf(UnknownFlagError);
    expect(term.stderrText()).toMatchInlineSnapshot(`
      "error unexpected option: '-host'

        tip a similar option exists: '--host'

            For more information, try 'acme ok --help'.
      "
    `);

    // -b=false with strictFlags: false does not set -f or -a
    let nonStrictFlags: Record<string, unknown> | undefined;
    const nonStrictApp = createTestBaseCli({
      strictFlags: false,
      commands: [
        command("ok", {
          flags: {
            bool: { type: Boolean, short: "b" },
            foo: { type: Boolean, short: "f" },
            all: { type: Boolean, short: "a" },
          },
          run(ctx) {
            nonStrictFlags = { ...ctx.flags };
          },
        }),
      ],
    });
    await nonStrictApp.run(["ok", "-b=false"], { terminal: term });

    expect(nonStrictFlags).toEqual({ bool: false, foo: false, all: false });

    // inheritGlobalFlags: false opts out of global flags, constraints, checks, and flag-bearing middlewares
    const utilEvents: string[] = [];
    const authMw = middleware({
      flags: { apiKey: { type: String, required: true } },
      setup(ctx) {
        utilEvents.push(`auth:${ctx.flags.apiKey}`);
      },
    });
    const traceMw = middleware(async (_ctx, next) => {
      utilEvents.push("trace");
      await next();
    });
    const utilCli = cli({
      name: "acme",
      version: "1.0.0",
      use: [authMw, traceMw],
      flags: [
        { token: { type: String, required: true } },
        oneOf({ json: Boolean }, { yaml: Boolean }),
      ],
      check: ({ flags }) => (flags.token ? undefined : "missing token"),
      onError(err) {
        utilEvents.push(`root-err:${(err as Error).message}`);

        return true;
      },
      commands: [
        command("util", {
          inheritGlobalFlags: false,
          commands: [
            command("sub", {
              flags: { dryRun: Boolean },
              run(ctx) {
                utilEvents.push(`sub:${String(ctx.flags.dryRun)}`);
              },
            }),
            command("fail", {
              run() {
                throw new Error("util-boom");
              },
            }),
          ],
          run() {
            utilEvents.push("util");
          },
        }),
      ],
    });

    const utilRes = await utilCli.run(["util", "sub", "--dry-run"], {
      terminal: term,
    });

    expect(utilRes.ok).toBeTruthy();
    expect(utilEvents).toEqual(["trace", "sub:true"]);

    const utilModel = utilCli.buildModel();
    const subNode = utilModel.tree.findNode(["util", "sub"])!;

    expect(getCommandFlags(utilModel, subNode).map((f) => f.name)).toEqual([
      "dryRun",
    ]);

    utilEvents.length = 0;
    const utilFailRes = await utilCli.run(["util", "fail"], { terminal: term });

    expect(utilFailRes.ok).toBeFalsy();
    expect(utilEvents).toEqual(["trace", "root-err:util-boom"]);

    // Root onError catches builtin command errors (e.g. help nonexistent)
    utilEvents.length = 0;
    const helpErrRes = await utilCli.run(["help", "nonexistent"], {
      terminal: term,
    });

    expect(helpErrRes.ok).toBeFalsy();
    expect(utilEvents).toEqual(["root-err:unknown command 'nonexistent'"]);

    // Scope-interleaved LIFO onError order: inner middleware onError runs before parent namespace onError
    const errOrder: string[] = [];
    const rootMw = middleware({
      onError() {
        errOrder.push("root-mw");
      },
    });
    const dbMw = middleware({
      onError() {
        errOrder.push("db-mw");
      },
    });
    const migrateMw = middleware({
      onError() {
        errOrder.push("migrate-mw");
      },
    });
    const errOrderCli = createTestBaseCli({
      use: [rootMw],
      onError() {
        errOrder.push("root");

        return true;
      },
      commands: [
        command("db", {
          use: [dbMw],
          onError() {
            errOrder.push("db");
          },
          commands: [
            command("migrate", {
              use: [migrateMw],
              onError() {
                errOrder.push("migrate");
              },
              run() {
                throw new Error("boom");
              },
            }),
          ],
        }),
      ],
    });
    await errOrderCli.run(["db", "migrate"], { terminal: term });

    expect(errOrder).toEqual([
      "migrate",
      "migrate-mw",
      "db",
      "db-mw",
      "root-mw",
      "root",
    ]);

    // ctx.run() inherits parent terminal, theme, and logger unless overridden
    const childTerm = createMemoryTerminal({ color: true });
    let childThemeAccent = "";
    let childLogLevel = "";
    const nestedCli = createTestBaseCli({
      commands: [
        command("parent", {
          async run(ctx) {
            await ctx.run(["child"]);
          },
        }),
        command("child", {
          run(ctx) {
            childThemeAccent = ctx.log.theme.accent("ok");
            childLogLevel = ctx.log.level;
            ctx.terminal.stdout.writeLine("from-child");
          },
        }),
      ],
    });
    await nestedCli.run(["parent"], {
      terminal: childTerm,
      theme: { accent: "magenta" },
      logger: { level: "debug" },
    });

    expect(childTerm.stdoutText()).toBe("from-child\n");
    expect(childLogLevel).toBe("debug");
    expect(childThemeAccent).toContain("\u001B[35m");
  });

  it("supports exclusive() branch-scoped required flags and Boolean / Types.Counter positional args", async () => {
    const term = createMemoryTerminal();
    let captured: unknown;

    const app = createTestBaseCli({
      commands: [
        command("login", {
          flags: exclusive(
            { token: String },
            {
              user: { type: String, required: true },
              pass: { type: String, required: true },
            },
          ),
          run(ctx) {
            captured = ctx.flags;
          },
        }),
        command("pos <flag> <count>", {
          args: { flag: Boolean, count: Types.Counter },
          run(ctx) {
            captured = ctx.args;
          },
        }),
      ],
    });

    // exclusive() allows omitting all branches, using token alone, or using user+pass together
    expect((await app.run(["login"], { terminal: term })).ok).toBeTruthy();
    expect(
      (await app.run(["login", "--token", "abc"], { terminal: term })).ok,
    ).toBeTruthy();
    expect(captured).toEqual({
      token: "abc",
      user: undefined,
      pass: undefined,
    });
    await expect(
      app.run(["login", "--user", "alice"], {
        terminal: term,
        throwOnError: true,
      }),
    ).rejects.toThrow(ConstraintError);
    expect(
      (
        await app.run(["login", "--user", "alice", "--pass", "s3cr3t"], {
          terminal: term,
        })
      ).ok,
    ).toBeTruthy();

    // Boolean & Types.Counter positional args convert properly
    expect(
      (await app.run(["pos", "true", "3"], { terminal: term })).ok,
    ).toBeTruthy();
    expect(captured).toEqual({ flag: true, count: 3 });

    await expect(
      app.run(["pos", "not-bool", "3"], { terminal: term, throwOnError: true }),
    ).rejects.toThrow(ValidationError);
    await expect(
      app.run(["pos", "false", "-1"], { terminal: term, throwOnError: true }),
    ).rejects.toThrow(ValidationError);
  });

  it("supports structured execution via cli.invoke() and ctx.invoke() without argv string round-tripping", async () => {
    const events: string[] = [];
    let captured: unknown;

    const objectSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (v: unknown) =>
          typeof v === "object" && v !== null && !Array.isArray(v)
            ? { value: v as Record<string, unknown> }
            : { issues: [{ message: "expected object" }] },
      },
    };

    const withAuth = middleware({
      setup() {
        events.push("setup");

        return { actor: "mcp" };
      },
      async run(_ctx, next) {
        events.push("mw:before");
        await next();
        events.push("mw:after");
      },
    });

    const app = createTestBaseCli({
      use: [withAuth],
      commands: [
        command("release <channel> -- [extra...]", {
          use: [withAuth],
          flags: [
            oneOf(
              { verbose: { type: Types.Counter, env: "VERBOSE" } },
              { quiet: Boolean },
            ),
            {
              inspect: { type: Number, implicitValue: 9229 },
              payload: objectSchema,
            },
          ],
          run(ctx) {
            captured = {
              args: ctx.args,
              flags: ctx.flags,
              actor: ctx.state.actor,
              doubleDash: ctx.raw.doubleDash,
            };
          },
        }),
        command("db [action]", {
          commands: [
            command("migrate", {
              run() {
                events.push("db:migrate");
              },
            }),
          ],
          run(ctx) {
            events.push(`db:self:${ctx.args.action ?? ""}`);
          },
        }),
        command("stop", {
          run(ctx) {
            ctx.exit(7);
          },
        }),
        command("bridge", {
          async run(ctx) {
            const res = await ctx.invoke({
              commandPath: ["db"],
              args: { action: "migrate" },
            });
            ctx.terminal.stdout.writeLine(`bridge:${res.exitCode}`);
          },
        }),
      ],
    });

    const term = createMemoryTerminal({ env: { VERBOSE: "5" } });
    // Preserves explicit counter 0 as provided (overrides env & satisfies oneOf), raw objects, IMPLICIT_FLAG_VALUE, and dash-prefixed args
    const res = await app.invoke(
      {
        commandPath: ["release"],
        args: { channel: "--help", extra: ["--dry-run", "-v"] },
        flags: {
          verbose: 0,
          inspect: IMPLICIT_FLAG_VALUE,
          payload: { nested: 42 },
        },
        doubleDash: ["--raw"],
      },
      { terminal: term },
    );

    expect(res).toEqual({ ok: true, exitCode: 0 });
    expect(events).toEqual(["setup", "mw:before", "mw:after"]);
    expect(captured).toEqual({
      args: { channel: "--help", extra: ["--dry-run", "-v"] },
      flags: {
        verbose: 0,
        quiet: false,
        inspect: 9229,
        payload: { nested: 42 },
      },
      actor: "mcp",
      doubleDash: ["--raw"],
    });

    // Runnable parent command does not misroute positional matching subcommand name, and ctx.invoke inherits terminal
    events.length = 0;
    const bridgeTerm = createMemoryTerminal();
    const bridgeRes = await app.run(["bridge"], { terminal: bridgeTerm });

    expect(bridgeRes.ok).toBeTruthy();
    expect(events).toContain("db:self:migrate");
    expect(events).not.toContain("db:migrate");
    expect(bridgeTerm.stdoutText()).toBe("bridge:0\n");

    // Rejects unknown flags and unknown args
    await expect(
      app.invoke(
        {
          commandPath: ["release"],
          args: { channel: "beta" },
          flags: { typo: true },
        },
        { terminal: term, throwOnError: true },
      ),
    ).rejects.toThrow(UnknownFlagError);
    await expect(
      app.invoke(
        {
          commandPath: ["release"],
          args: { channel: "beta", nope: "x" },
          flags: { verbose: 1 },
        },
        { terminal: term, throwOnError: true },
      ),
    ).rejects.toThrow(ValidationError);

    // Supports ctx.exit() cleanly
    const exitRes = await app.invoke(
      { commandPath: ["stop"] },
      { terminal: term, throwOnError: true },
    );

    expect(exitRes).toEqual({ ok: false, exitCode: 7 });
  });
});
