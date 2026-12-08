---
title: "@clerc/plugin-prompts"
---

# @clerc/plugin-prompts

Middleware that automatically prompts for missing required arguments and flags in interactive TTY sessions. Enum types map to `select` (or `multiselect` for variadic/array fields), invalid answers are validated inline using your Clerc schemas, and CI or piped runs still fail with standard missing-input errors.

## Installation

::: code-group

```sh [pnpm]
pnpm add @clerc/plugin-prompts
```

```sh [npm]
npm install @clerc/plugin-prompts
```

:::

## Usage

Attach `fallbackPrompts()` to `cli({ use: [...] })` or a command subtree via `use()`:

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

await app.runMain();
```

Try `deploy` (triggers prompts and inline integer validation on `--port`) vs passing all flags upfront:

<CliPlayground demo="plugin-prompts/fallbackPrompts" />

## `FallbackPromptsOptions`

In addition to all `PromptCommonOptions` (`input`, `output`, `signal`, `accessible`, `theme`, `color`, `unicode`), `fallbackPrompts()` accepts:

| Option       | Type                               | Default                          | Description                                            |
| ------------ | ---------------------------------- | -------------------------------- | ------------------------------------------------------ |
| `when`       | `(ctx: ResolveContext) => boolean` | `isTTY && isInputTTY && !env.CI` | Guard controlling whether missing inputs are prompted. |
| `cancelCode` | `number`                           | `130`                            | Exit code passed to `ctx.exit()` when a user cancels.  |

## Field Metadata (`meta.prompt`)

Importing `@clerc/plugin-prompts` augments `FlagCustomMeta` and `ArgCustomMeta`. Set `meta: { prompt: false }` to opt a required field out of interactive prompting, or pass a `PromptFieldOptions` object:

| Field         | Type                              | Description                                                    |
| ------------- | --------------------------------- | -------------------------------------------------------------- |
| `message`     | `string`                          | Custom prompt label (defaults to `description` or field name). |
| `placeholder` | `string`                          | Placeholder text for `text` prompts.                           |
| `password`    | `boolean`                         | Render a masked `password` prompt instead of `text`.           |
| `active`      | `string`                          | Custom active label for boolean `confirm` prompts.             |
| `inactive`    | `string`                          | Custom inactive label for boolean `confirm` prompts.           |
| `options`     | `readonly PromptOption<string>[]` | Explicit choice list (overrides auto-extracted enum options).  |
