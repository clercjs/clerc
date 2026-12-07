---
title: Spinners and Prompts
---

# Spinners and Prompts

Clerc includes task spinners on `ctx.log` and Clerc-styled interactive prompts (`@clerc/ui/prompts`, re-exported from `clerc/prompts`) built on `@clack/core`.

## Task Spinners (`ctx.log.task`)

`ctx.log.task(title, fn)` runs an animated spinner on interactive TTYs, lets you update status via `s.message(...)`, and prints a `done` line on success. On failure it clears the spinner and rethrows so Clerc reports the error once (pass `{ errorMessage }` if you also want a task-level error line). In CI or non-TTY environments, it falls back to static `step` and `done` lines.

```ts
import { cli, command } from "clerc";

const upload = command("upload", {
  async run(ctx) {
    await ctx.log.task("Uploading artifacts...", async (s) => {
      s.message("Compressing 14 chunks...");

      return "Uploaded 14 chunks in 420ms";
    });
  },
});

const app = cli({ name: "acme", version: "1.0.0", commands: [upload] });
```

<CliPlayground demo="prompts/taskSpinner" />

## Manual Spinner (`ctx.log.spinner`)

When you need explicit lifecycle control, use `ctx.log.spinner()`, which exposes `.start()`, `.message()`, `.stop()`, `.cancel()`, and `.error()`.

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const s = ctx.log.spinner();
s.start("Connecting to cluster...");
s.message("Authenticating...");
s.stop("Connected");
```

<CliPlayground demo="prompts/manualSpinner" />

## Interactive Prompts

`clerc/prompts` (also available standalone from `@clerc/ui/prompts`) provides Clerc-styled interactive prompts (`text`, `password`, `confirm`, `select`, `multiselect`, `autocomplete`, `isCancel`) using the same right-aligned word labels and `@clerc/theme` tokens as `ctx.log`. Non-interactive commands skip loading prompt widgets at startup. You can import it at the top level or lazily inside a command's `run()` handler:

```ts
import { cli, command } from "clerc";
import * as prompts from "clerc/prompts";

const deploy = command("deploy", {
  flags: {
    yes: { type: Boolean, short: "y", description: "Skip confirmation prompt" },
  },
  async run(ctx) {
    if (!ctx.flags.yes) {
      const confirmed = await prompts.confirm({
        message: "Deploy to production?",
      });
      if (!confirmed || prompts.isCancel(confirmed)) {
        return;
      }
    }

    await ctx.log.task("Deploying...", async () => "Deployed to production");
  },
});

const app = cli({ name: "acme", version: "1.0.0", commands: [deploy] });
```

<CliPlayground demo="prompts/interactivePrompts" />

## Non-TTY Safety and Piped Input

All interactive prompt helpers exported by `clerc/prompts` (`text`, `password`, `confirm`, `select`, `multiselect`, `autocomplete`) automatically guard against non-TTY execution: if `process.stdin.isTTY` or `process.stdout.isTTY` is `false` (and no custom `input`/`output` stream is supplied), they fail fast with a clear error instead of hanging CI jobs or scripts.

Pair `--yes` flags or `ctx.terminal.isInputTTY` + `ctx.terminal.readStdin()` with interactive prompts so your CLI works smoothly in both interactive terminals and automated pipelines:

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

## Automatic Fallback Prompts (`@clerc/plugin-prompts`)

Install `@clerc/plugin-prompts` and add `fallbackPrompts()` to `cli({ use: [...] })` to automatically prompt for missing required arguments and flags in interactive TTY sessions. Enum types map to `select` / `multiselect`, `meta: { prompt: { password: true } }` masks secrets, invalid input is validated inline without exiting, and CI or piped runs still fail with standard missing-argument/flag errors:

```ts
import { fallbackPrompts } from "@clerc/plugin-prompts";
import { Types, cli, command } from "clerc";

const deploy = command("deploy <env>", {
  args: {
    env: {
      type: Types.Enum("staging", "prod"),
      description: "Target environment",
    },
  },
  flags: {
    port: {
      type: Types.Integer({ min: 1, max: 65_535 }),
      required: true,
      description: "Server port",
    },
    token: {
      type: String,
      required: true,
      description: "API token",
      meta: { prompt: { password: true } },
    },
  },
  run(ctx) {
    ctx.log.success(`Deploying to ${ctx.args.env} on port ${ctx.flags.port}`);
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  use: [fallbackPrompts()],
  commands: [deploy],
});
```
