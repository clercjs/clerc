---
title: 上下文
---

# 上下文

每个命令处理函数、中间件和错误处理器都会收到强类型的上下文对象 `ctx`，包含解析后的参数与选项、日志器、终端 I/O、帮助输出与退出控制。

## 上下文类型层级

| 类型                                    | 使用位置                     | 类型保证                                                                       |
| --------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| `CliContext<TFlags, TState>`            | `onError(err, ctx)`          | 解析或路由失败时也会触发，`command`、`calledAs`、`flags`、`state` 可能不完整。 |
| `MiddlewareContext<TFlags, TState>`     | `middleware` `setup` / `run` | `command`、`calledAs`、`flags` 与 `state` 均已解析并完成类型推导。             |
| `CommandContext<TArgs, TFlags, TState>` | `command` / `cli` `run`      | 在此基础上补充由命令签名与 `args` 推导出的 `args`。                            |

### `ctx` 属性一览

| 属性              | 类型                                     | 说明                                                                                                                                                                    |
| ----------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.args`        | `TArgs`                                  | 已解析并校验的位置参数。                                                                                                                                                |
| `ctx.flags`       | `TFlags`                                 | 已解析并校验的命令、中间件与全局选项。                                                                                                                                  |
| `ctx.state`       | `State<TState>`                          | 上游中间件 `setup()` 注入的状态。                                                                                                                                       |
| `ctx.log`         | `Logger`                                 | 日志器，提供 `step`、`info`、`success`、`warn`、`error`、`debug`、`box`、`task`、`spinner`、`raw`、`child`。                                                            |
| `ctx.terminal`    | `Terminal`                               | 终端流与环境对象：`stdout.write`/`writeLine`、`stderr.write`/`writeLine`、`env`、`argv`、`cwd()`、`isTTY`、`isInputTTY`、`readStdin()`、`color`、`unicode`、`columns`。 |
| `ctx.help`        | `{ render, print }`                      | 渲染或打印根帮助及任意子命令帮助。                                                                                                                                      |
| `ctx.run`         | `(argv, options?) => Promise<RunResult>` | 在当前 CLI 实例上调用其他命令。                                                                                                                                         |
| `ctx.exit`        | `(code?: number) => never`               | 以指定退出码提前结束当前命令。                                                                                                                                          |
| `ctx.command`     | `Command`                                | 命中的 `Command` 定义（含 `meta`）。                                                                                                                                    |
| `ctx.commandPath` | `readonly string[]`                      | 规范化命令路径数组（如 `["db", "migrate"]`）。                                                                                                                          |
| `ctx.calledAs`    | `string`                                 | 实际输入的命令名或别名（如 `"db m"`）。                                                                                                                                 |
| `ctx.model`       | `CliModel`                               | CLI 模型（`meta`、`tree`、`globalFlags`、`groups`）。                                                                                                                   |
| `ctx.raw`         | `{ argv, unknown, doubleDash }`          | 原始 `argv`、未知选项（`strictFlags: false` 时）以及 `--` 之后的透传参数。                                                                                              |

## 提前退出（`ctx.exit`）

命令需要自行输出内容并以指定退出码结束时（例如格式检查工具发现差异后返回退出码 `3`），调用 `ctx.exit(code)`：

```ts
import { command } from "clerc";

const checkFormat = command("format-check", {
  flags: { ok: Boolean },
  run(ctx) {
    if (ctx.flags.ok) {
      ctx.exit(0);
    }

    ctx.log.warn("3 files need formatting");
    ctx.exit(3);
  },
});
```

- 外层中间件的 `finally` 块仍会执行。
- 跳过 `onError` 和默认错误诊断（需要输出错误诊断请抛出 `ClercError`）。
- `app.run()` 返回 `{ ok: code === 0, exitCode: code }`，`app.runMain()` 据此设置 `process.exitCode`。

## 读取管道输入（`ctx.terminal.readStdin`）

结合 `ctx.terminal.isInputTTY` 与 `await ctx.terminal.readStdin()` 支持管道输入（如 `cat a.ts | acme lint`）：

```ts
import { command } from "clerc";

const lint = command("lint [file]", {
  async run(ctx) {
    if (!ctx.args.file && !ctx.terminal.isInputTTY) {
      const source = await ctx.terminal.readStdin();
      ctx.log.info(`Read ${source.length} bytes from stdin`);

      return;
    }

    ctx.log.info(`Linting ${ctx.args.file ?? "."}`);
  },
});
```

测试中传入 `createMemoryTerminal({ stdin: "hello\n" })` 会将 `isInputTTY` 设为 `false`，并从 `readStdin()` 返回该字符串。

## 命令内调用其他子命令（`ctx.run`）

在命令或中间件内，可通过 `await ctx.run(argv, options)` 调用同一个 CLI 下的其他命令：

```ts
import { command } from "clerc";

const release = command("release", {
  async run(ctx) {
    const buildRes = await ctx.run(["build", "--minify"], {
      terminal: ctx.terminal,
    });
    if (!buildRes.ok) {
      ctx.exit(buildRes.exitCode);
    }
    ctx.log.success("Release ready");
  },
});
```

## 非严格选项模式与 `ctx.raw`

`strictFlags` 默认为 `true`，遇到未声明选项会抛出 `UnknownFlagError`。设为 `false` 后，未知选项会被收集到 `ctx.raw.unknown`：

```ts
import { cli, command } from "clerc";

const proxy = command("proxy", {
  run(ctx) {
    ctx.raw.argv; // original argv passed to run()
    ctx.raw.unknown; // e.g. { extra: "1", debug: true }
    ctx.raw.doubleDash; // tokens after "--"
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  strictFlags: false,
  commands: [proxy],
});
```

## `cli()` 全局配置项

| 配置项        | 类型                              | 默认值  | 说明                                                                                 |
| ------------- | --------------------------------- | ------- | ------------------------------------------------------------------------------------ |
| `name`        | `string`                          | `"cli"` | 程序名称，用于 `--help`、`--version`、错误提示、补全脚本与 MCP 服务。                |
| `version`     | `string`                          | `""`    | 非空时自动启用 `-V, --version` 与 `version` 子命令。                                 |
| `description` | `string`                          | `""`    | CLI 简介，展示在帮助首页与 MCP 服务说明中。                                          |
| `examples`    | `MetaAsyncGetter<ExampleInput[]>` | —       | 根级帮助示例（静态数组或同步/异步 `(meta) => ...` 函数）。                           |
| `notes`       | `MetaAsyncGetter<string[]>`       | —       | 根级帮助说明（静态数组或同步/异步 `(meta) => ...` 函数）。                           |
| `help`        | `boolean \| HelpOptions`          | `true`  | 定制帮助区块、页眉页脚或完整渲染器；设为 `false` 关闭。                              |
| `strictFlags` | `boolean`                         | `true`  | 未知选项默认报错；设为 `false` 则收入 `ctx.raw.unknown`。                            |
| `theme`       | `Partial<ThemeStyleMap>`          | —       | 全局覆写帮助、错误诊断与 `ctx.log` 的配色主题。                                      |
| `logger`      | `LoggerOptions`                   | —       | 传给 `ctx.log` 的默认 `level` 与 `scope`。                                           |
| `use`         | `Middleware[]`                    | `[]`    | 作用于所有用户命令的全局中间件（如 [`verbosity()`](/zh/guide/terminal/verbosity)）。 |
| `flags`       | `FlagsInput`                      | `{}`    | 所有用户命令继承的全局选项、分组与约束。                                             |
| `check`       | `CheckInput`                      | —       | 在中间件前执行的全局跨字段校验函数。                                                 |
| `onError`     | `ErrorHandler`                    | —       | 根级兜底错误处理器。                                                                 |
| `commands`    | `CommandItem[]`                   | `[]`    | 子命令列表，自动拍平嵌套数组、`group(...)`、`use(...)`、`completions()`、`mcp()`。   |
| `default`     | `Command`                         | —       | 不传子命令时默认执行的子命令（与 `run` 互斥）。                                      |
| `run`         | `CommandHandler`                  | —       | 单命令 CLI 的根执行函数（与 `default` 互斥）。                                       |

::: tip 内置选项自动让位
内置的 `-h, --help` 与 `-V, --version` 在遇到同名用户选项或短别名冲突时会自动让位。例如命令定义了 `host: { type: String, short: "h" }` 时，`-h` 会分配给 `--host`，`--help` 仍保留可用。
:::
