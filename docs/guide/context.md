---
title: Context
---

# Context

Command handlers, middlewares, and error handlers receive a typed context object (`ctx`) with parsed inputs, logging, terminal I/O, help rendering, and exit control.

## Context Hierarchy

| Type                                    | Available in                 | Key guarantees                                                                                |
| --------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------- |
| `CliContext<TFlags, TState>`            | `onError(err, ctx)`          | Runs even on parse or routing errors; `command`, `calledAs`, `flags`, `state` may be partial. |
| `MiddlewareContext<TFlags, TState>`     | `middleware` `setup` / `run` | `command`, `calledAs`, `flags`, and `state` are resolved and typed.                           |
| `CommandContext<TArgs, TFlags, TState>` | `command` / `cli` `run`      | Adds typed `args` inferred from the command signature and `args` options.                     |

### Properties on `ctx`

| Property          | Type                                     | Description                                                                                                                                                                             |
| ----------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.args`        | `TArgs`                                  | Parsed and validated positional arguments.                                                                                                                                              |
| `ctx.flags`       | `TFlags`                                 | Parsed and validated command, middleware, and global flags.                                                                                                                             |
| `ctx.state`       | `State<TState>`                          | Typed state returned by upstream middleware `setup()` hooks.                                                                                                                            |
| `ctx.log`         | `Logger`                                 | Logger with `step`, `info`, `success`, `warn`, `error`, `debug`, `box`, `task`, `spinner`, `raw`, `child`.                                                                              |
| `ctx.terminal`    | `Terminal`                               | Terminal streams and environment (`stdout.write`/`writeLine`, `stderr.write`/`writeLine`, `env`, `argv`, `cwd()`, `isTTY`, `isInputTTY`, `readStdin()`, `color`, `unicode`, `columns`). |
| `ctx.help`        | `{ render, print }`                      | Render or print `--help` for the root CLI or any command path.                                                                                                                          |
| `ctx.run`         | `(argv, options?) => Promise<RunResult>` | Invoke another command on the same CLI instance.                                                                                                                                        |
| `ctx.exit`        | `(code?: number) => never`               | Stop execution with a specific exit code.                                                                                                                                               |
| `ctx.command`     | `Command`                                | Matched `Command` definition (including `meta`).                                                                                                                                        |
| `ctx.commandPath` | `readonly string[]`                      | Canonical command segments (e.g. `["db", "migrate"]`).                                                                                                                                  |
| `ctx.calledAs`    | `string`                                 | Invoked command or alias string (e.g. `"db m"`).                                                                                                                                        |
| `ctx.model`       | `CliModel`                               | CLI model (`meta`, `tree`, `globalFlags`, `groups`).                                                                                                                                    |
| `ctx.raw`         | `{ argv, unknown, doubleDash }`          | Raw `argv`, unrecognized flags (when `strictFlags: false`), and post-`--` tokens.                                                                                                       |

## Early Exits (`ctx.exit`)

Call `ctx.exit(code)` to stop a command with a specific exit code—for example, a linter exiting with `1` or `3` after printing its own output:

```ts
import { command } from "clerc";

const checkFormat = command("format-check", {
  flags: { ok: Boolean },
  run(ctx) {
    if (ctx.flags.ok) {
      ctx.exit(0);
    }

    ctx.log.warn("3 files need formatting");
    ctx.exit(3);
  },
});
```

- Middleware `finally` blocks still run.
- Skips `onError` and default error output (throw `ClercError` when you want error diagnostics).
- `app.run()` resolves to `{ ok: code === 0, exitCode: code }`; `app.runMain()` sets `process.exitCode = code`.

## Reading Piped Stdin (`ctx.terminal.readStdin`)

Combine `ctx.terminal.isInputTTY` and `await ctx.terminal.readStdin()` to accept piped input alongside file arguments:

```ts
import { command } from "clerc";

const lint = command("lint [file]", {
  async run(ctx) {
    if (!ctx.args.file && !ctx.terminal.isInputTTY) {
      const source = await ctx.terminal.readStdin();
      ctx.log.info(`Read ${source.length} bytes from stdin`);

      return;
    }

    ctx.log.info(`Linting ${ctx.args.file ?? "."}`);
  },
});
```

In tests, `createMemoryTerminal({ stdin: "hello\n" })` sets `isInputTTY: false` and serves that string from `ctx.terminal.readStdin()`.

## Invoking Subcommands (`ctx.run`)

Commands and middlewares can invoke another command on the same CLI with `await ctx.run(argv, options)`:

```ts
import { command } from "clerc";

const release = command("release", {
  async run(ctx) {
    const buildRes = await ctx.run(["build", "--minify"], {
      terminal: ctx.terminal,
    });
    if (!buildRes.ok) {
      ctx.exit(buildRes.exitCode);
    }
    ctx.log.success("Release ready");
  },
});
```

## Non-Strict Flags and `ctx.raw`

By default, `strictFlags` is `true` and unrecognized flags throw `UnknownFlagError`. Set `strictFlags: false` on `cli()` to collect unknown flags in `ctx.raw.unknown`:

```ts
import { cli, command } from "clerc";

const proxy = command("proxy", {
  run(ctx) {
    ctx.raw.argv; // original argv passed to run()
    ctx.raw.unknown; // e.g. { extra: "1", debug: true }
    ctx.raw.doubleDash; // tokens after "--"
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  strictFlags: false,
  commands: [proxy],
});
```

## Global `cli()` Options

| Option        | Type                              | Default | Description                                                                                         |
| ------------- | --------------------------------- | ------- | --------------------------------------------------------------------------------------------------- |
| `name`        | `string`                          | `"cli"` | Program name used in `--help`, `--version`, diagnostics, completions, and MCP.                      |
| `version`     | `string`                          | `""`    | Enables built-in `-V, --version` and the `version` subcommand when non-empty.                       |
| `description` | `string`                          | `""`    | Short summary shown in help output and MCP server instructions.                                     |
| `examples`    | `MetaAsyncGetter<ExampleInput[]>` | —       | Root help examples (static array or sync/async `(meta) => ...` function).                           |
| `notes`       | `MetaAsyncGetter<string[]>`       | —       | Root help notes (static array or sync/async `(meta) => ...` function).                              |
| `help`        | `boolean \| HelpOptions`          | `true`  | Customize help sections, header/footer, or renderer; set `false` to disable.                        |
| `strictFlags` | `boolean`                         | `true`  | Reject unknown flags with `UnknownFlagError`; set `false` to collect in `ctx.raw.unknown`.          |
| `theme`       | `Partial<ThemeStyleMap>`          | —       | Override theme colors globally for help, diagnostics, and `ctx.log`.                                |
| `logger`      | `LoggerOptions`                   | —       | Default `level` and `scope` passed to `ctx.log`.                                                    |
| `use`         | `Middleware[]`                    | `[]`    | Global middlewares applied to every user command (e.g. [`verbosity()`](/guide/terminal/verbosity)). |
| `flags`       | `FlagsInput`                      | `{}`    | Global flags, groups, and constraints inherited by every user command.                              |
| `check`       | `CheckInput`                      | —       | Global cross-field check function(s) run before middlewares.                                        |
| `onError`     | `ErrorHandler`                    | —       | Root fallback error handler.                                                                        |
| `commands`    | `CommandItem[]`                   | `[]`    | Commands, nested arrays, `group(...)`, `use(...)`, `completions()`, `mcp()`.                        |
| `default`     | `Command`                         | —       | Default subcommand when invoked bare (mutually exclusive with `run`).                               |
| `run`         | `CommandHandler`                  | —       | Root handler for single-command CLIs (mutually exclusive with `default`).                           |

::: tip Built-in flags yield to user flags
Built-in `-h, --help` and `-V, --version` yield when your command or middleware defines a flag with the same long name or short alias. For example, defining `host: { type: String, short: "h" }` assigns `-h` to `--host` while keeping `--help` active.
:::
