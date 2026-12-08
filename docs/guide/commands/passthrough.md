---
title: Passthrough
---

# Passthrough (`stopParsing`)

For wrapper commands that forward trailing flags to a child process, configure `stopParsing`. Once triggered, the matching token and all remaining tokens are bound as raw positional arguments in `ctx.args`.

## Modes

- `"first-positional"`: stop parsing flags at the first positional argument (for `npx`-style `exec <cmd> [args...]`).
- `"unknown-flag"`: stop parsing flags at the first unrecognized flag and forward it as a positional.
- `(token) => boolean`: receives `{ kind, raw, index, positionalCount }` and stops parsing when it returns `true`.

```ts
import { command } from "clerc";

// ---cut---
const execCmd = command("exec <cmd> [args...]", {
  stopParsing: "first-positional",
  flags: {
    quiet: { type: Boolean, short: "q" },
  },
  run(ctx) {
    // $ acme exec -q git --status -s
    // ctx.flags.quiet -> true
    // ctx.args.cmd    -> "git"
    // ctx.args.args   -> ["--status", "-s"]
  },
});

const runCmd = command("run <env> <script> [args...]", {
  stopParsing: (token) =>
    token.kind === "positional" && token.positionalCount === 1,
  flags: { verbose: Boolean },
  run(ctx) {
    // $ acme run prod --verbose app.ts --port 3000
    // ctx.flags.verbose -> true
    // ctx.args.env      -> "prod"
    // ctx.args.script   -> "app.ts"
    // ctx.args.args     -> ["--port", "3000"]
  },
});
```

<CliPlayground demo="commands/stopParsing" />

::: tip Double-dash (`--`) passthrough
To capture arguments explicitly placed after `--` in the command signature, see [Arguments](/guide/arguments#double-dash-arguments).
:::
