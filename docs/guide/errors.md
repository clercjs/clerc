---
title: Error Handling
---

# Error Handling

Parse, validation, and constraint errors exit with code `2` and include the command's `usage` line and `--help` hint. Schema authoring errors (`InvalidSchemaError`) and runtime `ClercError` instances exit with code `1`. Unknown commands, flags, and enum values include closest-match typo suggestions.

## Typo Suggestions

<CliPlayground demo="errors/typoSuggestions" />

## Built-in Error Classes

Every built-in error extends `ClercError` with a `code` and `exitCode`:

| Error Class                    | `code`                    | `exitCode` | When thrown                                                                       |
| ------------------------------ | ------------------------- | ---------- | --------------------------------------------------------------------------------- |
| `UnknownCommandError`          | `ERR_UNKNOWN_COMMAND`     | `2`        | Subcommand does not match any command or alias (includes typo hint).              |
| `NoCommandError`               | `ERR_NO_COMMAND`          | `2`        | Invoked with no command when `help: false` and no root `run`.                     |
| `UnknownFlagError`             | `ERR_UNKNOWN_FLAG`        | `2`        | Unrecognized flag under `strictFlags: true` (includes typo hint).                 |
| `MissingRequiredFlagError`     | `ERR_MISSING_FLAG`        | `2`        | Required flag missing from both argv and `env`.                                   |
| `MissingFlagValueError`        | `ERR_MISSING_FLAG_VALUE`  | `2`        | Value flag passed with no value (suggests `--flag=-val` when followed by `-`).    |
| `MissingRequiredArgumentError` | `ERR_MISSING_ARGUMENT`    | `2`        | Required positional `<arg>` missing from argv and `env`.                          |
| `UnexpectedArgumentError`      | `ERR_UNEXPECTED_ARGUMENT` | `2`        | Extra positional arguments beyond the command signature.                          |
| `ValidationError`              | `ERR_VALIDATION`          | `2`        | Schema, constructor, or array bound (`unique`/`minItems`/`maxItems`) failure.     |
| `ConstraintError`              | `ERR_CONSTRAINT`          | `2`        | Flag combinator (`oneOf`/`exclusive`/`together`/`atLeastOne`) or `check` failure. |
| `InvalidSchemaError`           | `ERR_INVALID_SCHEMA`      | `1`        | Invalid command, flag, or argument configuration.                                 |
| `ClercError`                   | `ERR_CLI` (default)       | `1`        | Custom application errors thrown from handlers.                                   |

## Throwing `ClercError`

Throw `ClercError` in commands to render diagnostics with `code`, `exitCode`, `detail`, `hints`, `usage`, and `cause`:

```ts
import { ClercError, cli, command } from "clerc";

const publish = command("publish", {
  run() {
    throw new ClercError("not logged in to registry", {
      code: "ERR_AUTH",
      exitCode: 1,
      detail: "No token found in ~/.acmerc or ACME_TOKEN",
      usage: "acme login --registry https://registry.example.com",
    }).addHint("run 'acme login' first or set ACME_TOKEN");
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  commands: [publish],
});
```

<CliPlayground demo="errors/clercError" />

::: tip Stack traces and clean exits

- Set `DEBUG=1` or set `ctx.log.level = "debug"` (for example via the `verbosity()` middleware) to include stack traces in error diagnostics.
- To stop a command with a custom exit code and skip error output and `onError`, call `ctx.exit(code)`. See [Context](/guide/context#early-exits-ctx-exit).

:::

## Custom `onError` Handlers

Pass `onError(err, ctx)` on `command()`, `middleware()`, or `cli()`. Handlers run from innermost to outermost (command, then inner-to-outer middlewares, then root `cli`). Return `true` to mark the error as handled and suppress default output:

```ts
import { cli } from "clerc";

const app = cli({
  name: "acme",
  version: "1.0.0",
  onError(err, ctx) {
    ctx.log.error("Unhandled failure", Error.isError(err) ? err.message : err);

    return true;
  },
});
```

To format an error manually, use `formatDiagnostic(error, { theme, name, commandPath, verbose, showHelpHint })`.
