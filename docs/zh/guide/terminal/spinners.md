---
title: 进度动画
---

# 进度动画

`ctx.log` 提供异步任务进度（`log.task`）与手动控制 Spinner（`log.spinner`），也可通过 `@clerc/ui` 独立使用。

## 任务进度（`log.task`）

`ctx.log.task(title, fn, options)` 为异步任务显示进度动画。可在回调中调用 `s.message(...)` 更新状态，返回非空字符串可自定义完成文案（默认使用 `title`）。回调抛出异常时先清除动画再继续抛出；需要同时输出任务错误行时可传入 `{ errorMessage }`。

::: info 非 TTY 输出
在 CI 或重定向输出等非 TTY 环境下，`log.task()` 会输出静态 `step` 与 `done` 行。
:::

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

<CliPlayground demo="widgets/taskSpinner" />

## 手动 Spinner（`log.spinner`）

需要显式控制起止与状态时使用 `ctx.log.spinner(options)`，提供 `.start()`、`.message()`、`.stop()`、`.cancel()`、`.error()`、`.clear()` 和 `.isCancelled`：

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
const s = ctx.log.spinner();
s.start("Connecting to cluster...");
s.message("Authenticating...");
s.stop("Connected");
```

| 配置项          | 类型                | 默认值        | 说明                                      |
| --------------- | ------------------- | ------------- | ----------------------------------------- |
| `indicator`     | `"dots" \| "timer"` | `"dots"`      | 设为 `"timer"` 时显示耗时 `[Ns]`。        |
| `frames`        | `string[]`          | `◒◐◓◑`        | 自定义动画帧。                            |
| `delay`         | `number`            | `80`          | 帧间隔毫秒数。                            |
| `cancelMessage` | `string`            | `"Cancelled"` | 中断或调用 `.cancel()` 时的默认文案。     |
| `errorMessage`  | `string`            | `"Failed"`    | `.error()` 或 `task()` 失败时的默认文案。 |
| `signal`        | `AbortSignal`       | —             | 触发中断时取消 Spinner。                  |

<CliPlayground demo="widgets/manualSpinner" />
