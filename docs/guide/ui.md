---
title: Terminal UI
---

# Terminal UI

Clerc's terminal UI kit (`@clerc/ui`, styled by `@clerc/theme`) provides aligned logging, callout boxes, spinners, and interactive prompts sharing a single 5-character right-aligned label column and `│` detail rail.

Every command receives a configured logger on `ctx.log` (or call `createLogger()` standalone), and interactive prompts live under `clerc/prompts` (`@clerc/ui/prompts`).

| Primitive                                                              | Entry point     | Purpose                                                                                 |
| ---------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------- |
| `step`, `info`, `success`, `warn`, `error`, `debug`                    | `ctx.log`       | Aligned log lines with `│` detail rails, object inspect, error chains                   |
| `entry.line(...values)`                                                | `LogEntry`      | Append follow-up detail lines under an existing log entry                               |
| `log.child(scope)`                                                     | `ctx.log`       | Prefix output with `scope ›` sharing the parent level                                   |
| `log.box.*`                                                            | `ctx.log`       | Rounded callout panels (`step`, `info`, `success`, `warn`, `error`, `debug`)            |
| `log.task(title, fn, options)`                                         | `ctx.log`       | Animated TTY task spinner with automatic `done` / failure handling                      |
| `log.spinner(options)`                                                 | `ctx.log`       | Manual spinner lifecycle (`.start()`, `.message()`, `.stop()`, `.cancel()`, `.error()`) |
| `log.raw(text)`                                                        | `ctx.log`       | Unformatted `stdout` output (for JSON or piped data)                                    |
| `text`, `password`, `confirm`, `select`, `multiselect`, `autocomplete` | `clerc/prompts` | Interactive TTY prompts with inline validation and `isCancel()`                         |

## Log Lines and Formatting

The six log methods route `step`, `info`, `success`, and `debug` to `stdout`, and `warn` and `error` to `stderr`. Extra arguments render on a `│` rail: strings split by newline, objects format with `node:util` `inspect`, and `Error` instances print stack frames plus recursive `Caused by:` chains.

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

### Streaming Sub-lines and Scopes

Every log call returns a `LogEntry` with a chainable `.line(...values)` method. Appended lines inherit the parent's stream, `│` rail, and log level (if the parent entry was filtered out, `.line()` is a no-op).

`log.child(scope)` returns a scoped logger that prefixes messages with `scope ›` (nested calls join with `:`, e.g. `db:migrate ›`) while sharing the parent's mutable `level`.

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const dbLog = ctx.log.child("db");
const entry = dbLog.step("Applying migrations");
entry.line("0001_init.sql (12ms)");
entry.line("0002_indexes.sql (8ms)");
```

## Callout Boxes (`log.box.*`)

`ctx.log.box` exposes the same six levels (`step`, `info`, `success`, `warn`, `error`, `debug`) as rounded panels aligned to the label column. Pass a headline plus one or more detail lines to place the headline in the top border, or pass a single message for a border-only panel. Lines wrap to the terminal width and fall back to ASCII (`+---+`) when Unicode is unavailable.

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

`ctx.log.task(title, fn, options)` starts a TTY spinner, lets `fn` update the status line via `s.message(...)`, and resolves with a `done` line (using a returned non-empty string if provided, otherwise `title`). On thrown errors it clears the spinner and rethrows so Clerc prints the error once; pass `{ errorMessage }` if you also want a task-level `error` line. Non-TTY streams fall back to static `step` and `done` lines.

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

Use `ctx.log.spinner(options)` when you need direct lifecycle control over `.start()`, `.message()`, `.stop()`, `.cancel()`, `.error()`, `.clear()`, and `.isCancelled`.

| Option          | Type                | Default       | Description                                         |
| --------------- | ------------------- | ------------- | --------------------------------------------------- |
| `indicator`     | `"dots" \| "timer"` | `"dots"`      | Append an elapsed `[Ns]` timer when `"timer"`.      |
| `frames`        | `string[]`          | `◒◐◓◑`        | Custom animation frames (ASCII `-\|/` fallback).    |
| `delay`         | `number`            | `80`          | Milliseconds between frames.                        |
| `cancelMessage` | `string`            | `"Cancelled"` | Message printed when aborted or `.cancel()` called. |
| `errorMessage`  | `string`            | `"Failed"`    | Default message for `.error()` or failed `task()`.  |
| `signal`        | `AbortSignal`       | —             | Automatically cancels the spinner when aborted.     |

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

`clerc/prompts` (standalone: `@clerc/ui/prompts`, built on `@clack/core`) renders an inverted `ask` label and faint `│` rail while active, then collapses to a single `done <message> › <answer>` line on submit or `warn <message> › cancelled` on cancel. Validation failures turn the label and rail red inline without exiting.

Every prompt resolves to its typed value or `CANCEL_SYMBOL`. Check `isCancel(value)` before using the result.

| Function       | Returns                         | Key options                                                                  |
| -------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| `text`         | `string \| symbol`              | `placeholder`, `defaultValue`, `initialValue`, `validate`                    |
| `password`     | `string \| symbol`              | `mask` (`•` / `*`), `validate`                                               |
| `confirm`      | `boolean \| symbol`             | `active` (`"Yes"`), `inactive` (`"No"`), `initialValue`                      |
| `select`       | `Value \| symbol`               | `options` (`value`, `label`, `hint`, `disabled`), `initialValue`, `maxItems` |
| `multiselect`  | `Value[] \| symbol`             | `options`, `initialValues`, `required`, `cursorAt`, `maxItems`, `validate`   |
| `autocomplete` | `Value \| symbol`               | `options`, `placeholder`, `maxItems`, `validate`                             |
| `isCancel`     | `value is typeof CANCEL_SYMBOL` | Type guard for cancelled prompt results                                      |

All prompts also accept `PromptCommonOptions`: `input`, `output`, `signal`, `accessible`, `theme`, `color`, and `unicode`.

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

Switch between `deploy` (`select`, `multiselect`, `confirm`, `task`) and `init` (`text` with inline validation, `autocomplete`, `password`):

<CliPlayground demo="ui/interactivePrompts" />

### Non-TTY Safety and Piped Input

All prompt functions check `process.stdin.isTTY` and `process.stdout.isTTY` when custom streams are not provided, throwing immediately in CI or piped scripts instead of hanging. Pair `--yes` flags or `ctx.terminal.isInputTTY` + `ctx.terminal.readStdin()` when a command needs to work in both interactive shells and pipes:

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
> To prompt automatically whenever required arguments or flags are omitted, see [`@clerc/plugin-prompts`](/official-plugins/plugin-prompts).

## Levels, Raw Output, and Themes

By default `cli()` registers `-q, --quiet` (`"error"`) and `-v, --verbose` (`"debug"`), yielding if your command defines its own `-q` or `-v`, or disabled with `verbosity: false`.

- Change `ctx.log.level` (`"silent" | "error" | "warn" | "info" | "debug"`) at runtime.
- Write machine-readable data (such as JSON) to `stdout` without labels using `ctx.log.raw()`.
- Override semantic colors with `cli({ theme: { brand: ["bold", "cyan"] } })` (powered by `@clerc/theme`).

<CliPlayground demo="ui/logLevels" />
