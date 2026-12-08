---
title: 交互提问
---

# 交互提问

从 `clerc/prompts`（独立使用为 `@clerc/ui/prompts`）导入交互提问函数。每个函数都返回用户输入的值或 `CANCEL_SYMBOL`，使用结果前先用 `isCancel(value)` 判断是否取消。校验失败时会在原地显示错误信息并让用户重新输入。

## 可用原语

| 函数           | 返回值                          | 常用参数                                                                      |
| -------------- | ------------------------------- | ----------------------------------------------------------------------------- |
| `text`         | `string \| symbol`              | `placeholder`、`defaultValue`、`initialValue`、`validate`                     |
| `password`     | `string \| symbol`              | `mask`（`•` / `*`）、`validate`                                               |
| `confirm`      | `boolean \| symbol`             | `active`（`"Yes"`）、`inactive`（`"No"`）、`initialValue`                     |
| `select`       | `Value \| symbol`               | `options`（`value`、`label`、`hint`、`disabled`）、`initialValue`、`maxItems` |
| `multiselect`  | `Value[] \| symbol`             | `options`、`initialValues`、`required`、`cursorAt`、`maxItems`、`validate`    |
| `autocomplete` | `Value \| symbol`               | `options`、`placeholder`、`maxItems`、`validate`                              |
| `isCancel`     | `value is typeof CANCEL_SYMBOL` | 判断返回值是否为取消标记                                                      |

所有提问组件均支持通用选项 `PromptCommonOptions`：`input`、`output`、`signal`、`accessible`、`theme`、`color`、`unicode`。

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

可切换 `deploy`（`select`、`multiselect`、`confirm`、`task`）与 `init`（带校验的 `text`、`autocomplete`、`password`）：

<CliPlayground demo="prompts/interactivePrompts" />

## 非 TTY 环境与管道输入

::: info TTY 要求
提问组件需要在交互终端中运行，在 CI 或管道等非 TTY 环境下会直接抛错。
:::

需要同时支持管道输入时，根据 `ctx.terminal.isInputTTY` 切换到 `ctx.terminal.readStdin()`：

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

::: tip 自动补齐缺失参数
如需在缺少必填参数或选项时自动触发提问，见 [`@clerc/plugin-prompts`](/zh/packages/plugin-prompts)。
:::
