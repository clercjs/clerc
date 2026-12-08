---
title: 终端 UI
---

# 终端 UI

Clerc 提供终端日志、边框面板、Spinner 与交互提问组件。每个命令都自带 `ctx.log`（也可调用 `createLogger()` 独立创建）；交互提问组件位于 `clerc/prompts`（独立使用为 `@clerc/ui/prompts`）。

| 原语                                                                   | 入口            | 用途                                                                                           |
| ---------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------- |
| `step`、`info`、`success`、`warn`、`error`、`debug`                    | `ctx.log`       | 日志行，支持多行详情、对象格式化与 `Error` 原因链                                              |
| `entry.line(...values)`                                                | `LogEntry`      | 在已有日志条目下追加子行                                                                       |
| `log.child(scope)`                                                     | `ctx.log`       | 带 `scope ›` 前缀的子日志器，共享父级 `level`                                                  |
| `verbosity(options?)`                                                  | `cli({ use })`  | 内置中间件，注册 `-q, --quiet` 与 `-v, --verbose` 日志级别选项                                 |
| `log.box.*`                                                            | `ctx.log`       | 边框面板（`step`、`info`、`success`、`warn`、`error`、`debug`）                                |
| `log.task(title, fn, options)`                                         | `ctx.log`       | 异步任务进度 Spinner，自动处理完成与异常清理                                                   |
| `log.spinner(options)`                                                 | `ctx.log`       | 手动控制生命周期的 Spinner（`.start()` / `.message()` / `.stop()` / `.cancel()` / `.error()`） |
| `log.raw(text)`                                                        | `ctx.log`       | 向 `stdout` 输出原始文本（适合 JSON 或管道数据）                                               |
| `text`、`password`、`confirm`、`select`、`multiselect`、`autocomplete` | `clerc/prompts` | 交互式终端提问组件，支持校验与 `isCancel()`                                                    |

## 日志

`step`、`info`、`success`、`debug` 输出到 `stdout`，`warn`、`error` 输出到 `stderr`。附加参数会作为缩进详情行显示在消息下方，支持多行字符串、对象格式化与 `Error` 原因链。

```ts
import { createLogger } from "clerc";

const log = createLogger({ level: "debug" });

log.step("Building targets", "entry: src/index.ts", "minify: true");
log.info("Resolved config", { port: 3000, cache: true });
log.child("db").child("migrate").debug("Query took 1.2ms");
log.error(
  new TypeError("Invalid port", {
    cause: new Error("PORT env malformed"),
  }),
);
```

<CliPlayground demo="ui/alignedOutput" />

### 追加子行与命名空间

每次日志调用都返回带 `.line(...values)` 方法的 `LogEntry`，可在该条目下继续追加详情行，并继承其输出流和级别。

`log.child(scope)` 返回带 `scope ›` 前缀的子日志器（多层嵌套以 `:` 拼接，如 `db:migrate ›`），共享父级 `level`。

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const dbLog = ctx.log.child("db");
const entry = dbLog.step("Applying migrations");
entry.line("0001_init.sql (12ms)");
entry.line("0002_indexes.sql (8ms)");
```

## 日志级别与 `verbosity()`

挂载内置的 `verbosity()` 中间件即可注册 `-q, --quiet` 与 `-v, --verbose` 选项，按命令行参数自动调整 `ctx.log.level`：

```ts
import { cli, command, verbosity } from "clerc";

const build = command("build", {
  run(ctx) {
    ctx.log.debug("Using cached build graph");
    ctx.log.info("Compiling 42 modules");
    ctx.log.success("Build complete");
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  use: [verbosity({ quietLevel: "error", verboseLevel: "debug" })],
  commands: [build],
});
```

| 配置项         | 类型       | 默认值    | 说明                                    |
| -------------- | ---------- | --------- | --------------------------------------- |
| `quietLevel`   | `LogLevel` | `"error"` | 传入 `-q, --quiet` 时应用的日志级别。   |
| `verboseLevel` | `LogLevel` | `"debug"` | 传入 `-v, --verbose` 时应用的日志级别。 |

- 运行期可直接修改 `ctx.log.level`（`"silent" | "error" | "warn" | "info" | "debug"`），或通过 `cli({ logger: { level } })` 设置默认级别。
- 需要向 `stdout` 输出无格式数据（如 JSON）时使用 `ctx.log.raw()`。
- 通过 `cli({ theme: { brand: ["bold", "cyan"] } })` 覆盖配色。

<CliPlayground demo="ui/logLevels" />

## 边框面板（`log.box.*`）

`ctx.log.box` 为六个级别（`step`、`info`、`success`、`warn`、`error`、`debug`）提供带边框的提示面板。传入标题和详情行时，标题显示在上边框；只传一条消息时仅显示正文。长行会按终端宽度自动折行。

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
ctx.log.box.warn(
  "Dry run mode",
  "No remote changes were written.",
  `Pass ${ctx.log.theme.accent("--confirm")} to execute.`,
);
```

<CliPlayground demo="ui/calloutBox" />

## Spinner（`log.task`、`log.spinner`）

### 任务进度（`log.task`）

`ctx.log.task(title, fn, options)` 为异步任务显示进度动画。可在回调中调用 `s.message(...)` 更新状态，返回非空字符串可自定义完成文案（默认使用 `title`）。回调抛出异常时先清除动画再继续抛出；需要同时输出任务错误行时可传入 `{ errorMessage }`。非 TTY 环境下输出静态 `step` 与 `done` 行。

```ts
import { cli, command } from "clerc";

const upload = command("upload", {
  async run(ctx) {
    await ctx.log.task(
      "Uploading artifacts...",
      async (s) => {
        s.message("Compressing 14 chunks...");

        return "Uploaded 14 chunks in 420ms";
      },
      { indicator: "timer" },
    );
  },
});

const app = cli({ name: "acme", version: "2.0.0", commands: [upload] });
```

<CliPlayground demo="ui/taskSpinner" />

### 手动 Spinner（`log.spinner`）

需要显式控制起止与状态时使用 `ctx.log.spinner(options)`，提供 `.start()`、`.message()`、`.stop()`、`.cancel()`、`.error()`、`.clear()` 和 `.isCancelled`。

| 配置项          | 类型                | 默认值        | 说明                                      |
| --------------- | ------------------- | ------------- | ----------------------------------------- |
| `indicator`     | `"dots" \| "timer"` | `"dots"`      | 设为 `"timer"` 时显示耗时 `[Ns]`。        |
| `frames`        | `string[]`          | `◒◐◓◑`        | 自定义动画帧。                            |
| `delay`         | `number`            | `80`          | 帧间隔毫秒数。                            |
| `cancelMessage` | `string`            | `"Cancelled"` | 中断或调用 `.cancel()` 时的默认文案。     |
| `errorMessage`  | `string`            | `"Failed"`    | `.error()` 或 `task()` 失败时的默认文案。 |
| `signal`        | `AbortSignal`       | —             | 触发中断时取消 Spinner。                  |

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const s = ctx.log.spinner();
s.start("Connecting to cluster...");
s.message("Authenticating...");
s.stop("Connected");
```

<CliPlayground demo="ui/manualSpinner" />

## 交互提问（`clerc/prompts`）

从 `clerc/prompts`（独立使用为 `@clerc/ui/prompts`）导入交互提问函数。每个函数都返回用户输入的值或 `CANCEL_SYMBOL`，使用结果前先用 `isCancel(value)` 判断是否取消。校验失败时会在原地显示错误信息并让用户重新输入。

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

<CliPlayground demo="ui/interactivePrompts" />

### 非 TTY 环境与管道输入

提问组件需要在交互终端中运行，在 CI 或管道等非 TTY 环境下会直接抛错。需要同时支持管道输入时，根据 `ctx.terminal.isInputTTY` 切换到 `ctx.terminal.readStdin()`：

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

> [!TIP]
> 如需在缺少必填参数或选项时自动触发提问，见 [`@clerc/plugin-prompts`](/zh/packages/plugin-prompts)。
