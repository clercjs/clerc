---
title: Prompts
---

# Prompts

Import interactive prompts from `clerc/prompts` (or `@clerc/ui/prompts` standalone). Every prompt resolves to the user's answer or `CANCEL_SYMBOL`. Check `isCancel(value)` before using the result. When validation fails, the prompt displays the error inline and lets the user re-enter.

## Prompt Primitives

| Function       | Returns                         | Key options                                                                  |
| -------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| `text`         | `string \| symbol`              | `placeholder`, `defaultValue`, `initialValue`, `validate`                    |
| `password`     | `string \| symbol`              | `mask` (`•` / `*`), `validate`                                               |
| `confirm`      | `boolean \| symbol`             | `active` (`"Yes"`), `inactive` (`"No"`), `initialValue`                      |
| `select`       | `Value \| symbol`               | `options` (`value`, `label`, `hint`, `disabled`), `initialValue`, `maxItems` |
| `multiselect`  | `Value[] \| symbol`             | `options`, `initialValues`, `required`, `cursorAt`, `maxItems`, `validate`   |
| `autocomplete` | `Value \| symbol`               | `options`, `placeholder`, `maxItems`, `validate`                             |
| `isCancel`     | `value is typeof CANCEL_SYMBOL` | Type guard for cancelled prompt results                                      |

All prompts accept `PromptCommonOptions`: `input`, `output`, `signal`, `accessible`, `theme`, `color`, and `unicode`.

```ts
import * as prompts from "clerc/prompts";

const name = await prompts.text({
  message: "Project name",
  placeholder: "my-cli",
  validate: (val) =>
    /^[a-z0-9-]+$/.test((val ?? "").trim())
      ? undefined
      : "Use lowercase letters, digits, and hyphens only",
});
if (prompts.isCancel(name)) {
  process.exit(130);
}

const env = await prompts.select({
  message: "Select target environment",
  options: [
    { value: "staging", label: "staging", hint: "us-east-1" },
    { value: "prod", label: "prod", hint: "multi-region" },
  ],
});

const steps = await prompts.multiselect({
  message: "Select deploy steps",
  options: [
    { value: "cache", label: "Warm edge cache", hint: "recommended" },
    { value: "sourcemaps", label: "Upload source maps" },
  ],
  initialValues: ["cache"],
});

const runtime = await prompts.autocomplete({
  message: "Target runtime",
  placeholder: "Type to filter...",
  options: [
    { value: "node", label: "Node.js 24", hint: "ESM native" },
    { value: "cloudflare", label: "Cloudflare Workers", hint: "edge" },
  ],
});

const token = await prompts.password({ message: "Registry token" });
const ok = await prompts.confirm({ message: "Proceed?", initialValue: true });
```

Switch between `deploy` (`select`, `multiselect`, `confirm`, `task`) and `init` (`text` with validation, `autocomplete`, `password`):

<CliPlayground demo="prompts/interactivePrompts" />

## Non-TTY and Piped Input

::: info TTY requirement
Prompts require an interactive TTY and throw in non-interactive environments such as CI or piped scripts.
:::

When a command should also accept piped input, branch on `ctx.terminal.isInputTTY` and read from `ctx.terminal.readStdin()`:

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

::: tip Automatic missing-input prompts
To prompt automatically whenever required arguments or flags are omitted, see [`@clerc/plugin-prompts`](/packages/plugin-prompts).
:::
