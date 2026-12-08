---
title: Arguments
---

# Positional Arguments

Declare positional arguments in the command signature using angle brackets `<required>` and square brackets `[optional]`.

## Signature Syntax

| Token           | Meaning                       | Inferred `ctx.args` type (default `String`) |
| --------------- | ----------------------------- | ------------------------------------------- |
| `<env>`         | Required single argument      | `string`                                    |
| `[region]`      | Optional single argument      | `string \| undefined`                       |
| `<files...>`    | Required variadic (1 or more) | `string[]`                                  |
| `[files...]`    | Optional variadic (0 or more) | `string[]`                                  |
| `-- [extra...]` | Arguments captured after `--` | `string[]`                                  |

Kebab-case names convert to camelCase keys on `ctx.args` (for example, `<out-dir>` becomes `ctx.args.outDir`).

```ts
import { command } from "clerc";

const copy = command("copy <source-path> [dest-path] [extra-files...]", {
  args: {
    sourcePath: { description: "Source file" },
    destPath: { default: "./dist", description: "Destination directory" },
    extraFiles: {
      unique: true,
      description: "Additional files to copy",
    },
  },
  run(ctx) {
    ctx.args;
    //  ^?
  },
});
```

::: tip Compile-time key checking
Keys in `args` are checked against the command signature—mistyping `sourcePth` is a TypeScript error. Variadic arguments also support `unique`, `minItems`, and `maxItems`.
:::

<CliPlayground demo="arguments/signature" />

## Defaults and Environment Fallbacks

Optional arguments support `default` values or factory functions. Both required and optional arguments support `env` fallbacks:

```ts
import { command } from "clerc";

// ---cut---
const deploy = command("deploy <token> [region]", {
  args: {
    token: {
      env: "DEPLOY_TOKEN",
      description: "API token (or set DEPLOY_TOKEN)",
    },
    region: {
      default: "us-east-1",
      description: "Target region",
    },
  },
  run(ctx) {
    // If DEPLOY_TOKEN="sec_123" is set in env:
    // $ acme deploy -> ctx.args.token === "sec_123", ctx.args.region === "us-east-1"
    ctx.args.token;
    //       ^?
    ctx.args.region;
    //       ^?
  },
});
```

When a required argument with `env` is missing from both `argv` and `process.env`, the error includes the variable name:

<CliPlayground demo="arguments/envFallback" />

## Double-Dash (`--`) Arguments

`--` stops flag parsing. Behavior depends on the command signature:

1. **Named arguments after `--`** (`"test [filter] -- [vitest-args...]"`): tokens before `--` bind to `filter`; tokens after `--` bind to `ctx.args.vitestArgs` with type validation and `--help` docs.
2. **Bare `--` in signature** (`"run <script> --"`): tokens before `--` bind to `<script>`; tokens after `--` are stored in `ctx.raw.doubleDash`.
3. **No `--` in signature** (`"rm <file>"`): `acme rm -- -weird-name.txt` binds `-weird-name.txt` to `<file>`.

```ts
import { command } from "clerc";

// ---cut---
const runScript = command("run <script> -- [pass-through...]", {
  run(ctx) {
    // $ acme run build -- --watch --port 4000
    ctx.args.script; // "build"
    ctx.args.passThrough; // ["--watch", "--port", "4000"]
    ctx.raw.doubleDash; // ["--watch", "--port", "4000"]
  },
});
```

<CliPlayground demo="arguments/doubleDash" />
