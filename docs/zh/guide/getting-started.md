---
title: 快速开始
---

# 快速开始

Clerc 是面向 Node.js 的强类型命令行框架。`--help`、`--version`、选项校验、拼写建议和终端日志均已内置。

## 安装

::: code-group

```sh [pnpm]
pnpm add clerc
```

```sh [npm]
npm install clerc
```

```sh [yarn]
yarn add clerc
```

:::

## 第一个 CLI

新建 `cli.ts`：

```ts
import { Types, cli, command } from "clerc";

const deploy = command("deploy <env> [region]", {
  aliases: "d",
  description: "Deploy service to target environment",
  args: {
    env: {
      type: Types.Enum("staging", "prod"),
      description: "Target environment",
    },
    region: {
      default: "us-east-1",
      description: "Cloud region",
    },
  },
  flags: {
    port: {
      type: Types.Integer({ min: 1, max: 65_535 }),
      short: "p",
      default: 3000,
      env: "PORT",
      description: "Server port",
    },
    dryRun: {
      type: Boolean,
      short: "n",
      description: "Preview without deploying",
    },
  },
  run(ctx) {
    const { env, region } = ctx.args;
    //      ^?
    const { port, dryRun } = ctx.flags;
    //      ^?

    ctx.log.step(`Deploying to ${env} (${region})`, `port=${port}`);
    if (dryRun) {
      ctx.log.box.info("Dry run", "No remote resources were modified.");
    } else {
      ctx.log.success("Deployment complete");
    }
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  description: "Build and deploy TypeScript services",
  commands: [deploy],
});

await app.runMain();
```

将鼠标悬停在上方代码中的 `env`、`region`、`port` 或 `dryRun` 上，可以查看根据命令签名和选项定义推导出的类型。

运行：

<TerminalWindow command="node cli.ts deploy prod -p 8080 -n" :lines='[" {brand:step} {bold:Deploying to prod (us-east-1)}","      {faint:│} {muted:port=8080}"," {cyan:info} {faint:╭─} {bold:Dry run} {faint:───────────────────────────────╮}","      {faint:│}  {muted:No remote resources were modified.}     {faint:│}","      {faint:╰─────────────────────────────────────────╯}"]' />

## 在线交互演示

<CliPlayground demo="getting-started" variant="compact" />

## `runMain()` 与 `run()`

| 方法                           | 行为                                                           | 适用场景                             |
| ------------------------------ | -------------------------------------------------------------- | ------------------------------------ |
| `await app.runMain()`          | 读取 `process.argv`，报错时输出诊断并设置 `process.exitCode`。 | CLI 可执行入口文件（`bin`）。        |
| `await app.run(argv, options)` | 使用显式传入的 `argv` 和 `terminal` 运行，直接返回结果。       | 单元测试、命令内互相调用、MCP 服务。 |

## 包一览

| 包名                                                                   | 用途                                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `clerc`                                                                | 核心 CLI 框架：命令、选项、参数、类型校验、帮助输出、错误诊断与终端 UI。                   |
| [`@clerc/ui`](/zh/guide/terminal/logger)                               | 独立终端 UI 包：日志、方框、Spinner 与交互提问（已由 `clerc` 和 `clerc/prompts` 重导出）。 |
| [`@clerc/terminal`](/zh/guide/context)                                 | 零依赖终端流、终端能力检测与内存测试终端（已由 `clerc` 重导出）。                          |
| [`@clerc/theme`](/zh/guide/terminal/themes)                            | 终端配色主题与样式工具（已由 `clerc` 重导出）。                                            |
| [`@clerc/plugin-completions`](/zh/packages/plugin-completions)         | Bash、Zsh、Fish 与 PowerShell 自动补全（`completions()`）。                                |
| [`@clerc/plugin-mcp`](/zh/packages/plugin-mcp)                         | 将 CLI 暴露为 Model Context Protocol 服务器（`mcp()`），支持 stdio 与 Streamable HTTP。    |
| [`@clerc/plugin-update-notifier`](/zh/packages/plugin-update-notifier) | 检查 npm 上的新版本（`updateNotifier()`）。                                                |
| [`@clerc/plugin-prompts`](/zh/packages/plugin-prompts)                 | 在交互终端下自动提示补齐缺失的必填参数与选项（`fallbackPrompts()`）。                      |
| [`@clerc/docgen`](/zh/packages/docgen)                                 | 从 CLI 定义生成 Unix `man(7)` 手册页与 Markdown 参考文档。                                 |
