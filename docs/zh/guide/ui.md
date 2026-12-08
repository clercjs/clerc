---
title: 终端 UI
---

# 终端 UI

Clerc 的终端 UI 套件（`@clerc/ui`，配色由 `@clerc/theme` 驱动）提供对齐日志、圆角边框面板、Spinner 与交互提问组件，所有原语共享同一套 5 字符右对齐标签列与 `│` 详情竖线。

命令上下文默认自带 `ctx.log`（也可通过 `createLogger()` 独立创建），交互提问组件位于 `clerc/prompts`（独立入口 `@clerc/ui/prompts`）。

| 原语                                                                   | 入口            | 用途                                                                                           |
| ---------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------- |
| `step`、`info`、`success`、`warn`、`error`、`debug`                    | `ctx.log`       | 对齐日志行，支持 `│` 详情、对象高亮格式化和 `Error` 原因链                                     |
| `entry.line(...values)`                                                | `LogEntry`      | 在已有日志条目下流式追加子行                                                                   |
| `log.child(scope)`                                                     | `ctx.log`       | 带 `scope ›` 命名空间前缀的子日志器，共享父级 `level`                                          |
| `log.box.*`                                                            | `ctx.log`       | 圆角边框面板（`step`、`info`、`success`、`warn`、`error`、`debug`）                            |
| `log.task(title, fn, options)`                                         | `ctx.log`       | TTY 任务进度 Spinner，自动输出 `done` 并在异常时清理现场                                       |
| `log.spinner(options)`                                                 | `ctx.log`       | 手动控制生命周期的 Spinner（`.start()` / `.message()` / `.stop()` / `.cancel()` / `.error()`） |
| `log.raw(text)`                                                        | `ctx.log`       | 输出无格式原始文本到 `stdout`（适合 JSON 或管道数据）                                          |
| `text`、`password`、`confirm`、`select`、`multiselect`、`autocomplete` | `clerc/prompts` | 交互式 TTY 提问组件，支持原地校验与 `isCancel()`                                               |

## 日志行与格式化

六个日志方法中，`step`、`info`、`success`、`debug` 输出到 `stdout`，`warn`、`error` 输出到 `stderr`。附加参数沿 `│` 竖线缩进展示：字符串按换行拆分，普通对象经 `node:util` `inspect` 格式化，`Error` 自动提取堆栈并递归打印 `Caused by:` 原因链。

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

### 流式追加子行与命名空间

每次日志调用都会返回带 `.line(...values)` 方法的 `LogEntry`，支持链式追加子行并自动继承父条目的输出流、竖线和级别过滤（父条目被过滤时 `.line()` 为空操作）。

`log.child(scope)` 返回带 `scope ›` 前缀的子日志器（多层嵌套以 `:` 拼接，如 `db:migrate ›`），并与父日志器共享运行期 `level`。

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const dbLog = ctx.log.child("db");
const entry = dbLog.step("正在执行数据库迁移");
entry.line("0001_init.sql (12ms)");
entry.line("0002_indexes.sql (8ms)");
```

## 边框面板（`log.box.*`）

`ctx.log.box` 提供同样的六个级别（`step`、`info`、`success`、`warn`、`error`、`debug`），渲染与标签列对齐的圆角边框面板。传入标题和附加详情时，标题嵌入上边框；仅传一条消息时只渲染正文。内容按终端列宽自动折行，不支持 Unicode 时自动降级为 ASCII（`+---+`）。

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
ctx.log.box.warn(
  "Dry run 模式",
  "未修改任何远程资源。",
  `传入 ${ctx.log.theme.accent("--confirm")} 执行真实发布。`,
);
```

<CliPlayground demo="ui/calloutBox" />

## Spinner（`log.task`、`log.spinner`）

### 任务进度（`log.task`）

`ctx.log.task(title, fn, options)` 在 TTY 终端启动动画 Spinner，可通过 `s.message(...)` 更新状态，成功时输出 `done`（如果回调返回非空字符串则以其作为文案，否则使用 `title`）。抛出异常时先清除 Spinner 再重新抛出，由 Clerc 统一报错一次；如需同时打印任务级错误行可传入 `{ errorMessage }`。非 TTY 环境自动降级为静态 `step` / `done` 行。

```ts
import { cli, command } from "clerc";

const upload = command("upload", {
  async run(ctx) {
    await ctx.log.task(
      "正在上传构建产物...",
      async (s) => {
        s.message("正在压缩 14 个分块...");

        return "已上传 14 个分块 (420ms)";
      },
      { indicator: "timer" },
    );
  },
});

const app = cli({ name: "acme", version: "2.0.0", commands: [upload] });
```

<CliPlayground demo="ui/taskSpinner" />

### 手动 Spinner（`log.spinner`）

需要显式控制起止与状态切换时使用 `ctx.log.spinner(options)`，提供 `.start()`、`.message()`、`.stop()`、`.cancel()`、`.error()`、`.clear()` 和 `.isCancelled`。

| 配置项          | 类型                | 默认值        | 说明                                           |
| --------------- | ------------------- | ------------- | ---------------------------------------------- |
| `indicator`     | `"dots" \| "timer"` | `"dots"`      | 设为 `"timer"` 时在行尾显示耗时 `[Ns]`。       |
| `frames`        | `string[]`          | `◒◐◓◑`        | 自定义动画帧（非 Unicode 自动降级为 `-\|/`）。 |
| `delay`         | `number`            | `80`          | 帧间隔毫秒数。                                 |
| `cancelMessage` | `string`            | `"Cancelled"` | 中断或调用 `.cancel()` 时的默认文案。          |
| `errorMessage`  | `string`            | `"Failed"`    | `.error()` 或 `task()` 失败时的默认文案。      |
| `signal`        | `AbortSignal`       | —             | 触发中断时自动取消 Spinner。                   |

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const s = ctx.log.spinner();
s.start("正在连接集群...");
s.message("校验凭证...");
s.stop("已连接");
```

<CliPlayground demo="ui/manualSpinner" />

## 交互提问（`clerc/prompts`）

`clerc/prompts`（独立入口 `@clerc/ui/prompts`，基于 `@clack/core` 构建）激活时左侧显示反白 `ask` 标签与浅灰 `│` 竖线；提交后收拢为单行 `done <标题> › <结果>`，取消后收拢为 `warn <标题> › cancelled`。校验失败时标签和竖线原地切换为红色提示重输，不会退出进程。

所有提问函数都会返回目标值或 `CANCEL_SYMBOL`，使用前请先用 `isCancel(value)` 判断是否取消。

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
      : "仅允许小写字母、数字和连字符",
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
    { value: "cache", label: "Warm edge cache", hint: "推荐" },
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
const ok = await prompts.confirm({ message: "确认继续？", initialValue: true });
```

可切换 `deploy`（`select`、`multiselect`、`confirm`、`task`）与 `init`（带原地校验的 `text`、`autocomplete`、`password`）：

<CliPlayground demo="ui/interactivePrompts" />

### 非 TTY 保护与管道输入

未传入自定义流时，所有提问函数都会检查 `process.stdin.isTTY` 与 `process.stdout.isTTY`，在 CI 或管道环境中立即抛错而不是卡死。需要同时兼容交互终端与管道脚本时，配合 `--yes` 或 `ctx.terminal.isInputTTY` + `ctx.terminal.readStdin()`：

```ts
import { command } from "clerc";
import * as prompts from "clerc/prompts";

const setSecret = command("set-secret <name>", {
  async run(ctx) {
    const value = ctx.terminal.isInputTTY
      ? await prompts.password({ message: `输入 ${ctx.args.name} 的值:` })
      : (await ctx.terminal.readStdin()).trim();

    if (prompts.isCancel(value)) {
      return;
    }
    ctx.log.success(`已保存 ${ctx.args.name}（${value.length} 字符）`);
  },
});
```

> [!TIP]
> 如需在缺少必填参数或选项时自动触发提问，请查看官方插件 [`@clerc/plugin-prompts`](/zh/official-plugins/plugin-prompts)。

## 日志级别、原始输出与主题

`cli()` 默认挂载 `-q, --quiet`（`"error"`）与 `-v, --verbose`（`"debug"`），如果命令自定义了 `-q` 或 `-v` 会自动让位，也可通过 `verbosity: false` 关闭。

- 运行期可直接修改 `ctx.log.level`（`"silent" | "error" | "warn" | "info" | "debug"`）。
- 需要向 `stdout` 输出无标签的机器可读内容（如 JSON）时使用 `ctx.log.raw()`。
- 通过 `cli({ theme: { brand: ["bold", "cyan"] } })` 覆盖 `@clerc/theme` 语义配色。

<CliPlayground demo="ui/logLevels" />
