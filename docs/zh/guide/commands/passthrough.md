---
title: 参数透传
---

# 参数透传（`stopParsing`）

编写需要把后续选项原样交给子进程的包装命令时，配置 `stopParsing`。一旦触发，该 token 及之后的所有参数都会作为原始位置参数绑定到 `ctx.args`。

## 支持模式

- `"first-positional"`：遇到第一个位置参数时停止解析选项（适合 `exec <cmd> [args...]`）。
- `"unknown-flag"`：遇到第一个未知选项时停止解析，将其及后续参数作为位置参数。
- `(token) => boolean`：接收 `{ kind, raw, index, positionalCount }`，返回 `true` 时停止解析。

```ts
import { command } from "clerc";

// ---cut---
const execCmd = command("exec <cmd> [args...]", {
  stopParsing: "first-positional",
  flags: {
    quiet: { type: Boolean, short: "q" },
  },
  run(ctx) {
    // $ acme exec -q git --status -s
    // ctx.flags.quiet -> true
    // ctx.args.cmd    -> "git"
    // ctx.args.args   -> ["--status", "-s"]
  },
});

const runCmd = command("run <env> <script> [args...]", {
  stopParsing: (token) =>
    token.kind === "positional" && token.positionalCount === 1,
  flags: { verbose: Boolean },
  run(ctx) {
    // $ acme run prod --verbose app.ts --port 3000
    // ctx.flags.verbose -> true
    // ctx.args.env      -> "prod"
    // ctx.args.script   -> "app.ts"
    // ctx.args.args     -> ["--port", "3000"]
  },
});
```

<CliPlayground demo="commands/stopParsing" />

::: tip `--` 分隔符透传
如果在命令签名中显式捕获 `--` 之后的参数，见 [位置参数](/zh/guide/arguments#分隔符与透传参数)。
:::
