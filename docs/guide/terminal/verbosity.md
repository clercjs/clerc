---
title: Verbosity
---

# Verbosity (`verbosity()`)

Mount the built-in `verbosity()` middleware to register `-q, --quiet` and `-v, --verbose` flags that adjust `ctx.log.level` automatically.

## Usage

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

<CliPlayground demo="logging/logLevels" />

## `VerbosityOptions`

| Option         | Type       | Default   | Description                                   |
| -------------- | ---------- | --------- | --------------------------------------------- |
| `quietLevel`   | `LogLevel` | `"error"` | Level applied when `-q, --quiet` is passed.   |
| `verboseLevel` | `LogLevel` | `"debug"` | Level applied when `-v, --verbose` is passed. |

## Log Levels

Available levels on `ctx.log.level` are `"silent"`, `"error"`, `"warn"`, `"info"` (default), and `"debug"`. Set a default via `cli({ logger: { level, scope } })` or assign `ctx.log.level` directly at runtime.
