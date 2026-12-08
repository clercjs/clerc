---
title: Spinners
---

# Spinners

`ctx.log` provides an async task runner (`log.task`) and a manual spinner handle (`log.spinner`), also available standalone from `@clerc/ui`.

## Task Spinner (`log.task`)

`ctx.log.task(title, fn, options)` runs an async task with a spinner. Call `s.message(...)` inside `fn` to update the status, and return a non-empty string to customize the completion message (defaults to `title`). If `fn` throws, the spinner clears and the error propagates; pass `{ errorMessage }` to also print a task error line.

::: info Non-TTY streams
On non-TTY streams (such as CI logs or redirected output), `log.task()` prints static `step` and `done` lines.
:::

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

<CliPlayground demo="widgets/taskSpinner" />

## Manual Spinner (`log.spinner`)

Use `ctx.log.spinner(options)` for direct lifecycle control via `.start()`, `.message()`, `.stop()`, `.cancel()`, `.error()`, `.clear()`, and `.isCancelled`:

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const s = ctx.log.spinner();
s.start("Connecting to cluster...");
s.message("Authenticating...");
s.stop("Connected");
```

| Option          | Type                | Default       | Description                                         |
| --------------- | ------------------- | ------------- | --------------------------------------------------- |
| `indicator`     | `"dots" \| "timer"` | `"dots"`      | Show an elapsed `[Ns]` timer when `"timer"`.        |
| `frames`        | `string[]`          | `◒◐◓◑`        | Custom animation frames.                            |
| `delay`         | `number`            | `80`          | Milliseconds between frames.                        |
| `cancelMessage` | `string`            | `"Cancelled"` | Message printed when aborted or `.cancel()` called. |
| `errorMessage`  | `string`            | `"Failed"`    | Default message for `.error()` or failed `task()`.  |
| `signal`        | `AbortSignal`       | —             | Cancels the spinner when aborted.                   |

<CliPlayground demo="widgets/manualSpinner" />
