---
title: "@clerc/plugin-prompts"
---

# @clerc/plugin-prompts

Middleware that prompts for missing required arguments and flags in interactive TTY sessions. Enum types use `select` (or `multiselect` for array and variadic fields), and answers validate inline against your Clerc schemas.

::: info Non-TTY & CI
In CI or non-TTY environments, prompting is skipped and Clerc reports missing required inputs as usual.
:::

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

Try `deploy` (prompts for missing inputs and validates `--port` inline) vs passing all flags upfront:

<CliPlayground demo="plugin-prompts/fallbackPrompts" />

## `FallbackPromptsOptions`

In addition to all `PromptCommonOptions` (`input`, `output`, `signal`, `accessible`, `theme`, `color`, `unicode`), `fallbackPrompts()` accepts:

| Option       | Type                               | Default                          | Description                                           |
| ------------ | ---------------------------------- | -------------------------------- | ----------------------------------------------------- |
| `when`       | `(ctx: ResolveContext) => boolean` | `isTTY && isInputTTY && !env.CI` | Controls whether missing inputs trigger prompts.      |
| `cancelCode` | `number`                           | `130`                            | Exit code passed to `ctx.exit()` when a user cancels. |

## Field Metadata (`meta.prompt`)

Importing `@clerc/plugin-prompts` augments `FlagCustomMeta` and `ArgCustomMeta`. Set `meta: { prompt: false }` to opt a required field out of prompting, or pass a `PromptFieldOptions` object:

| Field         | Type                              | Description                                                    |
| ------------- | --------------------------------- | -------------------------------------------------------------- |
| `message`     | `string`                          | Custom prompt label (defaults to `description` or field name). |
| `placeholder` | `string`                          | Placeholder text for `text` prompts.                           |
| `password`    | `boolean`                         | Use a masked `password` prompt.                                |
| `active`      | `string`                          | Custom active label for boolean `confirm` prompts.             |
| `inactive`    | `string`                          | Custom inactive label for boolean `confirm` prompts.           |
| `options`     | `readonly PromptOption<string>[]` | Explicit choice list (overrides auto-extracted enum options).  |
