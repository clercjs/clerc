---
title: Terminal UI
---

# Terminal UI

Clerc includes terminal logging, callout boxes, spinners, and interactive prompts. Every command gets a logger on `ctx.log` (or call `createLogger()` standalone); prompts live under `clerc/prompts` (`@clerc/ui/prompts` standalone).

| Primitive                                                              | Entry point     | Purpose                                                                               |
| ---------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------- |
| `step`, `info`, `success`, `warn`, `error`, `debug`                    | `ctx.log`       | Log lines with multiline details, object formatting, and `Error` cause chains         |
| `entry.line(...values)`                                                | `LogEntry`      | Append follow-up detail lines under an existing log entry                             |
| `log.child(scope)`                                                     | `ctx.log`       | Prefix output with `scope ›`, sharing the parent log level                            |
| `verbosity(options?)`                                                  | `cli({ use })`  | Built-in middleware adding `-q, --quiet` and `-v, --verbose` log-level flags          |
| `log.box.*`                                                            | `ctx.log`       | Framed callout panels (`step`, `info`, `success`, `warn`, `error`, `debug`)           |
| `log.task(title, fn, options)`                                         | `ctx.log`       | Async task spinner with automatic completion and cleanup                              |
| `log.spinner(options)`                                                 | `ctx.log`       | Manual spinner control (`.start()`, `.message()`, `.stop()`, `.cancel()`, `.error()`) |
| `log.raw(text)`                                                        | `ctx.log`       | Plain `stdout` output for JSON or piped data                                          |
| `text`, `password`, `confirm`, `select`, `multiselect`, `autocomplete` | `clerc/prompts` | Interactive terminal prompts with validation and `isCancel()`                         |

## Logging

`step`, `info`, `success`, and `debug` write to `stdout`; `warn` and `error` write to `stderr`. Extra arguments appear as indented detail lines below the message, formatting multiline strings, objects, and `Error` cause chains.

```ts
import { createLogger } from "clerc";

const log = createLogger({ level: "debug" });

log.step("Building targets", "entry: src/index.ts", "minify: true");
log.info("Resolved config", { port: 3000, cache: true });
log.child("db").child("migrate").debug("Query took 1.2ms");
log.error(
  new TypeError("Invalid port", {
    cause: new Error("PORT env malformed"),
  }),
);
```

<CliPlayground demo="ui/alignedOutput" />

### Sub-lines and Scopes

Every log call returns a `LogEntry` with a chainable `.line(...values)` method to append detail lines under that entry, inheriting its stream and level.

`log.child(scope)` returns a scoped logger that prefixes messages with `scope ›` (nested scopes join with `:`, such as `db:migrate ›`) and shares the parent's `level`.

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const dbLog = ctx.log.child("db");
const entry = dbLog.step("Applying migrations");
entry.line("0001_init.sql (12ms)");
entry.line("0002_indexes.sql (8ms)");
```

## Log Levels and `verbosity()`

Mount the built-in `verbosity()` middleware to add `-q, --quiet` and `-v, --verbose` flags that adjust `ctx.log.level` automatically:

```ts
import { cli, command, verbosity } from "clerc";

const build = command("build", {
  run(ctx) {
    ctx.log.debug("Using cached build graph");
    ctx.log.info("Compiling 42 modules");
    ctx.log.success("Build complete");
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  use: [verbosity({ quietLevel: "error", verboseLevel: "debug" })],
  commands: [build],
});
```

| Option         | Type       | Default   | Description                                   |
| -------------- | ---------- | --------- | --------------------------------------------- |
| `quietLevel`   | `LogLevel` | `"error"` | Level applied when `-q, --quiet` is passed.   |
| `verboseLevel` | `LogLevel` | `"debug"` | Level applied when `-v, --verbose` is passed. |

- Set `ctx.log.level` (`"silent" | "error" | "warn" | "info" | "debug"`) directly at runtime, or set a default via `cli({ logger: { level } })`.
- Use `ctx.log.raw()` to write unformatted data (such as JSON) to `stdout`.
- Override colors with `cli({ theme: { brand: ["bold", "cyan"] } })`.

<CliPlayground demo="ui/logLevels" />

## Callout Boxes (`log.box.*`)

`ctx.log.box` provides framed panels for all six levels (`step`, `info`, `success`, `warn`, `error`, `debug`). Pass a title and detail lines to place the title in the top border, or pass a single message for a body-only box. Long lines wrap to the terminal width.

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
ctx.log.box.warn(
  "Dry run mode",
  "No remote changes were written.",
  `Pass ${ctx.log.theme.accent("--confirm")} to execute.`,
);
```

<CliPlayground demo="ui/calloutBox" />

## Spinners (`log.task`, `log.spinner`)

### Task Spinner (`log.task`)

`ctx.log.task(title, fn, options)` runs an async task with a spinner. Call `s.message(...)` inside `fn` to update the status, and return a non-empty string to customize the completion message (defaults to `title`). If `fn` throws, the spinner clears and the error propagates; pass `{ errorMessage }` to also print a task error line. On non-TTY streams it prints plain `step` and `done` lines.

```ts
import { cli, command } from "clerc";

const upload = command("upload", {
  async run(ctx) {
    await ctx.log.task(
      "Uploading artifacts...",
      async (s) => {
        s.message("Compressing 14 chunks...");

        return "Uploaded 14 chunks in 420ms";
      },
      { indicator: "timer" },
    );
  },
});

const app = cli({ name: "acme", version: "2.0.0", commands: [upload] });
```

<CliPlayground demo="ui/taskSpinner" />

### Manual Spinner (`log.spinner`)

Use `ctx.log.spinner(options)` for direct control via `.start()`, `.message()`, `.stop()`, `.cancel()`, `.error()`, `.clear()`, and `.isCancelled`.

| Option          | Type                | Default       | Description                                         |
| --------------- | ------------------- | ------------- | --------------------------------------------------- |
| `indicator`     | `"dots" \| "timer"` | `"dots"`      | Show an elapsed `[Ns]` timer when `"timer"`.        |
| `frames`        | `string[]`          | `◒◐◓◑`        | Custom animation frames.                            |
| `delay`         | `number`            | `80`          | Milliseconds between frames.                        |
| `cancelMessage` | `string`            | `"Cancelled"` | Message printed when aborted or `.cancel()` called. |
| `errorMessage`  | `string`            | `"Failed"`    | Default message for `.error()` or failed `task()`.  |
| `signal`        | `AbortSignal`       | —             | Cancels the spinner when aborted.                   |

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const s = ctx.log.spinner();
s.start("Connecting to cluster...");
s.message("Authenticating...");
s.stop("Connected");
```

<CliPlayground demo="ui/manualSpinner" />

## Interactive Prompts (`clerc/prompts`)

Import prompts from `clerc/prompts` (or `@clerc/ui/prompts` standalone). Every prompt resolves to the user's answer or `CANCEL_SYMBOL`—check `isCancel(value)` before using the result. When validation fails, the prompt displays the error inline and lets the user re-enter.

| Function       | Returns                         | Key options                                                                  |
| -------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| `text`         | `string \| symbol`              | `placeholder`, `defaultValue`, `initialValue`, `validate`                    |
| `password`     | `string \| symbol`              | `mask` (`•` / `*`), `validate`                                               |
| `confirm`      | `boolean \| symbol`             | `active` (`"Yes"`), `inactive` (`"No"`), `initialValue`                      |
| `select`       | `Value \| symbol`               | `options` (`value`, `label`, `hint`, `disabled`), `initialValue`, `maxItems` |
| `multiselect`  | `Value[] \| symbol`             | `options`, `initialValues`, `required`, `cursorAt`, `maxItems`, `validate`   |
| `autocomplete` | `Value \| symbol`               | `options`, `placeholder`, `maxItems`, `validate`                             |
| `isCancel`     | `value is typeof CANCEL_SYMBOL` | Type guard for cancelled prompt results                                      |

All prompts accept `PromptCommonOptions`: `input`, `output`, `signal`, `accessible`, `theme`, `color`, and `unicode`.

```ts
import * as prompts from "clerc/prompts";

const name = await prompts.text({
  message: "Project name",
  placeholder: "my-cli",
  validate: (val) =>
    /^[a-z0-9-]+$/.test((val ?? "").trim())
      ? undefined
      : "Use lowercase letters, digits, and hyphens only",
});
if (prompts.isCancel(name)) {
  process.exit(130);
}

const env = await prompts.select({
  message: "Select target environment",
  options: [
    { value: "staging", label: "staging", hint: "us-east-1" },
    { value: "prod", label: "prod", hint: "multi-region" },
  ],
});

const steps = await prompts.multiselect({
  message: "Select deploy steps",
  options: [
    { value: "cache", label: "Warm edge cache", hint: "recommended" },
    { value: "sourcemaps", label: "Upload source maps" },
  ],
  initialValues: ["cache"],
});

const runtime = await prompts.autocomplete({
  message: "Target runtime",
  placeholder: "Type to filter...",
  options: [
    { value: "node", label: "Node.js 24", hint: "ESM native" },
    { value: "cloudflare", label: "Cloudflare Workers", hint: "edge" },
  ],
});

const token = await prompts.password({ message: "Registry token" });
const ok = await prompts.confirm({ message: "Proceed?", initialValue: true });
```

Switch between `deploy` (`select`, `multiselect`, `confirm`, `task`) and `init` (`text` with validation, `autocomplete`, `password`):

<CliPlayground demo="ui/interactivePrompts" />

### Non-TTY and Piped Input

Prompts require a TTY and throw in non-interactive environments such as CI or piped commands. When a command should also accept piped input, branch on `ctx.terminal.isInputTTY` and read from `ctx.terminal.readStdin()`:

```ts
import { command } from "clerc";
import * as prompts from "clerc/prompts";

const setSecret = command("set-secret <name>", {
  async run(ctx) {
    const value = ctx.terminal.isInputTTY
      ? await prompts.password({ message: `Value for ${ctx.args.name}:` })
      : (await ctx.terminal.readStdin()).trim();

    if (prompts.isCancel(value)) {
      return;
    }
    ctx.log.success(`Saved ${ctx.args.name} (${value.length} chars)`);
  },
});
```

> [!TIP]
> To prompt automatically whenever required arguments or flags are omitted, see [`@clerc/plugin-prompts`](/packages/plugin-prompts).
