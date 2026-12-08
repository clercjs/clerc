---
title: "@clerc/plugin-prompts"
---

# @clerc/plugin-prompts

在交互终端中缺少必填参数或选项时自动提示补齐的中间件。字符串枚举使用 `select`（数组和可变参数使用 `multiselect`），输入按你的 Clerc Schema 原地校验。

::: info 非 TTY 与 CI 环境
在 CI 或非 TTY 环境下会跳过自动提问，按常规报告缺参错误。
:::

## 安装

::: code-group

```sh [pnpm]
pnpm add @clerc/plugin-prompts
```

```sh [npm]
npm install @clerc/plugin-prompts
```

:::

## 用法

在 `cli({ use: [...] })` 中全局挂载，或通过 `use()` 挂载到指定命令子树：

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

对比直接运行 `deploy`（依次提问并对 `--port` 进行原地校验）与显式传入全部参数：

<CliPlayground demo="plugin-prompts/fallbackPrompts" />

## `FallbackPromptsOptions` 配置项

除支持全部 `PromptCommonOptions`（`input`、`output`、`signal`、`accessible`、`theme`、`color`、`unicode`）外，`fallbackPrompts()` 还提供：

| 配置项       | 类型                               | 默认值                           | 说明                                       |
| ------------ | ---------------------------------- | -------------------------------- | ------------------------------------------ |
| `when`       | `(ctx: ResolveContext) => boolean` | `isTTY && isInputTTY && !env.CI` | 决定当前运行环境是否启用自动缺参提问。     |
| `cancelCode` | `number`                           | `130`                            | 用户取消提问时传给 `ctx.exit()` 的退出码。 |

## 字段元数据（`meta.prompt`）

引入 `@clerc/plugin-prompts` 会自动扩展 `FlagCustomMeta` 与 `ArgCustomMeta`。设为 `meta: { prompt: false }` 可跳过该字段的自动提问，或传入 `PromptFieldOptions` 定制交互行为：

| 字段          | 类型                              | 说明                                                |
| ------------- | --------------------------------- | --------------------------------------------------- |
| `message`     | `string`                          | 自定义提问标题（默认使用 `description` 或字段名）。 |
| `placeholder` | `string`                          | `text` 输入框占位提示。                             |
| `password`    | `boolean`                         | 使用密文 `password` 输入框。                        |
| `active`      | `string`                          | 布尔 `confirm` 提示的确认文案。                     |
| `inactive`    | `string`                          | 布尔 `confirm` 提示的取消文案。                     |
| `options`     | `readonly PromptOption<string>[]` | 显式指定选项列表（覆盖从枚举自动提取的候选）。      |
