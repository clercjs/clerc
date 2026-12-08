---
title: Logger
---

# Logger

Every command receives a configured logger on `ctx.log`. You can also create a standalone logger with `createLogger()` from `"clerc"` or `"@clerc/ui"`.

## Log Methods

`step`, `info`, `success`, and `debug` write to `stdout`; `warn` and `error` write to `stderr`. Extra arguments render on indented lines below the message, formatting multiline strings, objects, and `Error` cause chains:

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

<CliPlayground demo="logging/alignedOutput" />

## Sub-lines and Scopes

Every log call returns a `LogEntry` with a chainable `.line(...values)` method to append detail lines under that entry, inheriting its stream and level.

`log.child(scope)` returns a scoped logger that prefixes messages with `scope ›` (nested scopes join with `:`, such as `db:migrate ›`) and shares the parent's `level`:

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const dbLog = ctx.log.child("db");
const entry = dbLog.step("Applying migrations");
entry.line("0001_init.sql (12ms)");
entry.line("0002_indexes.sql (8ms)");
```

## Raw Output (`log.raw`)

Use `ctx.log.raw()` to write unformatted text (such as JSON or piped output) directly to `stdout` (still suppressed under `"silent"`):

```ts
import { command } from "clerc";

const inspect = command("inspect", {
  flags: { json: Boolean },
  run(ctx) {
    const config = { port: 3000, cache: true };
    if (ctx.flags.json) {
      ctx.log.raw(JSON.stringify(config, null, 2));

      return;
    }
    ctx.log.info("Resolved config", config);
  },
});
```

::: tip Built-in logger features

- Control log levels via `-q` / `-v` flags: [Verbosity](/guide/terminal/verbosity)
- Framed callout panels: [Boxes](/guide/terminal/boxes)
- Async task and manual progress spinners: [Spinners](/guide/terminal/spinners)
  :::
