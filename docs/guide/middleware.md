---
title: Middleware
---

# Middleware

Middlewares wrap command execution and can bundle shared flags, checks, error handlers, and typed `ctx.state`.

::: info When middlewares run
Middlewares run after a command matches and its inputs validate. Built-in `--help` and `--version` skip middlewares.
:::

## Function Middleware

Pass an async function `(ctx, next) => ...` to `middleware()`. Wrap `await next()` in `try / finally` for cleanup:

```ts
import { cli, middleware } from "clerc";

const withTiming = middleware(async (ctx, next) => {
  const start = performance.now();
  try {
    await next();
  } finally {
    const ms = (performance.now() - start).toFixed(1);
    ctx.log.debug(`${ctx.calledAs} completed in ${ms}ms`);
  }
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withTiming],
});
```

## Typed `ctx.state` (`setup` + `run`)

Middleware state lives on `ctx.state`. Use the object form `middleware({ use, flags, resolve, check, onError, setup, run })` to declare flags and return derived state from `setup(ctx)`. Both the middleware's own `run(ctx, next)` and downstream middlewares and commands receive the inferred `ctx.state` type:

```ts
import { cli, command, middleware } from "clerc";

const withDb = middleware({
  flags: {
    config: { type: String, default: "acme.json" },
  },
  async setup(ctx) {
    const db = {
      url: `sqlite://${ctx.flags.config}`,
      query: async (sql: string) => [{ id: 1, sql }],
      close: async () => {},
    };

    return { db };
  },
  async run(ctx, next) {
    try {
      await next();
    } finally {
      await ctx.state.db.close();
    }
  },
});

const users = command("users", {
  use: [withDb],
  async run(ctx) {
    ctx.state.db;
    //        ^?
    const rows = await ctx.state.db.query("SELECT * FROM users");
    ctx.log.info(`Loaded ${rows.length} rows`);
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withDb],
  commands: [users],
});
```

<CliPlayground demo="middleware/onionState" />

## Built-in `verbosity()` Middleware

`clerc` exports a built-in `verbosity(options?)` middleware that registers `-q, --quiet` and `-v, --verbose` flags to adjust `ctx.log.level`:

```ts
import { cli, verbosity } from "clerc";

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [verbosity({ quietLevel: "error", verboseLevel: "debug" })],
});
```

See [Log Levels and `verbosity()`](/guide/ui#log-levels-and-verbosity) for options and an interactive example.

## Execution Order and Deduplication

1. **Dependencies run first**: if middleware `B` declares `use: [A]`, `A` runs before `B`.
2. **Each instance runs once**: referencing `withDb` on both `command("users", { use: [withDb] })` (for static typing) and an outer `use(withDb, [users])` or `cli({ use: [withDb] })` runs `withDb` once.
3. **Outer wraps inner**: in `use: [first, second]`, `first` starts earlier and finishes after `second`'s `finally` block. Put outer middleware such as `updateNotifier()` first in `cli({ use: [updateNotifier(), ...] })`.

## Module Augmentation (`CustomState`)

When authoring standalone helpers that read ambient state across the CLI, augment `CustomState` on `"clerc"`:

```ts
declare module "clerc" {
  interface CustomState {
    readonly requestId?: string;
  }
}
```

## Pre-Validation Input Resolution (`resolve`)

Use `resolve(ctx)` to fill missing arguments or flags from external sources (such as config files or interactive prompts) after CLI and `env` parsing and before defaults, required checks, and `check()` run. Resolution precedence is `CLI > env > resolve hooks (in order) > default`, and `ctx.validateFlag` / `ctx.validateArg` validate candidate values against the command schema:

```ts
import { readFile } from "node:fs/promises";

import { ClercError, cli, command, middleware } from "clerc";

const withConfigFile = middleware({
  flags: {
    config: { type: String, default: "acme.json" },
  },
  async resolve(ctx) {
    const file = ctx.flags.config ?? "acme.json";
    const data = JSON.parse(await readFile(file, "utf8")) as Record<
      string,
      unknown
    >;

    const flags: Record<string, unknown> = {};
    for (const desc of ctx.descriptors.flags) {
      if (ctx.provided.flags.has(desc.name) || !(desc.name in data)) {
        continue;
      }
      const check = await ctx.validateFlag(desc.name, data[desc.name]);
      if (!check.ok) {
        throw new ClercError(
          `invalid '${desc.name}' in ${file}: ${check.message}`,
        );
      }
      flags[desc.name] = check.value;
    }

    return { flags };
  },
});

const serve = command("serve", {
  flags: {
    port: { type: Number, default: 3000 },
  },
  run(ctx) {
    ctx.log.info(`Listening on ${ctx.flags.port}`);
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withConfigFile],
  commands: [serve],
});
```
