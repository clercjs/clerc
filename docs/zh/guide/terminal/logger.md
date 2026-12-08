---
title: 日志
---

# 日志

每个命令上下文都自带 `ctx.log`，也可从 `"clerc"` 或 `"@clerc/ui"` 独立调用 `createLogger()`。

## 日志方法

`step`、`info`、`success`、`debug` 输出到 `stdout`，`warn`、`error` 输出到 `stderr`。附加参数会作为缩进详情行显示在消息下方，支持多行字符串、对象格式化与 `Error` 原因链：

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

<CliPlayground demo="logging/alignedOutput" />

## 追加子行与命名空间

每次日志调用都返回带 `.line(...values)` 方法的 `LogEntry`，可在该条目下继续追加详情行，并继承其输出流和级别。

`log.child(scope)` 返回带 `scope ›` 前缀的子日志器（多层嵌套以 `:` 拼接，如 `db:migrate ›`），共享父级 `level`：

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const dbLog = ctx.log.child("db");
const entry = dbLog.step("Applying migrations");
entry.line("0001_init.sql (12ms)");
entry.line("0002_indexes.sql (8ms)");
```

## 原始输出（`log.raw`）

需要向 `stdout` 输出无格式文本（如 JSON 或管道数据）时使用 `ctx.log.raw()`（在 `"silent"` 级别下依然静默）：

```ts
import { command } from "clerc";

const inspect = command("inspect", {
  flags: { json: Boolean },
  run(ctx) {
    const config = { port: 3000, cache: true };
    if (ctx.flags.json) {
      ctx.log.raw(JSON.stringify(config, null, 2));

      return;
    }
    ctx.log.info("Resolved config", config);
  },
});
```

::: tip 相关功能

- 通过 `-q` / `-v` 控制日志级别：[详细度](/zh/guide/terminal/verbosity)
- 带边框的提示面板：[边框面板](/zh/guide/terminal/boxes)
- 异步任务与手动进度动画：[进度动画](/zh/guide/terminal/spinners)
  :::
