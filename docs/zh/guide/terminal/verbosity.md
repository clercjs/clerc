---
title: 详细度
---

# 详细度（`verbosity()`）

挂载内置的 `verbosity()` 中间件即可注册 `-q, --quiet` 与 `-v, --verbose` 选项，按命令行参数自动调整 `ctx.log.level`。

## 用法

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

<CliPlayground demo="logging/logLevels" />

## `VerbosityOptions`

| 配置项         | 类型       | 默认值    | 说明                                    |
| -------------- | ---------- | --------- | --------------------------------------- |
| `quietLevel`   | `LogLevel` | `"error"` | 传入 `-q, --quiet` 时应用的日志级别。   |
| `verboseLevel` | `LogLevel` | `"debug"` | 传入 `-v, --verbose` 时应用的日志级别。 |

## 日志级别

`ctx.log.level` 支持 `"silent"`、`"error"`、`"warn"`、`"info"`（默认）和 `"debug"`。可通过 `cli({ logger: { level, scope } })` 设置默认值，或在运行期直接赋值修改 `ctx.log.level`。
