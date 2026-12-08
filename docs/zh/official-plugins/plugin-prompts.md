---
title: "@clerc/plugin-prompts"
---

# @clerc/plugin-prompts

交互式 TTY 下缺少必填位置参数或选项时自动触发提问补齐的中间件插件。字符串枚举自动映射为 `select`（数组/可变参数映射为 `multiselect`），非法输入直接调用你的 Clerc Schema 原地校验重输；在 CI 或非 TTY 管道下仍按常规缺参报错。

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

在 `cli({ use: [...] })` 或通过 `use()` 挂载到指定命令子树：

```ts
import { fallbackPrompts } from "@clerc/plugin-prompts";
import { Types, cli, command } from "clerc";

const deploy = command("deploy <env>", {
  args: {
    env: {
      type: Types.Enum("staging", "prod"),
      description: "目标环境",
    },
  },
  flags: {
    port: {
      type: Types.Integer({ min: 1, max: 65_535 }),
      required: true,
      description: "服务端口",
    },
    token: {
      type: String,
      required: true,
      description: "API Token",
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

对比直接运行 `deploy`（依次提问并对 `--port` 进行原地整数校验）与显式传入全部参数：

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
| `password`    | `boolean`                         | 改用密文 `password` 输入框。                        |
| `active`      | `string`                          | 布尔 `confirm` 提示的确认文案。                     |
| `inactive`    | `string`                          | 布尔 `confirm` 提示的取消文案。                     |
| `options`     | `readonly PromptOption<string>[]` | 显式指定选项列表（覆盖从枚举自动提取的候选）。      |
