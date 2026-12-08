---
title: 命令
---

# 命令

使用 `command(spec, options)` 定义命令，并传给 `cli({ commands: [...] })`。

## 定义命令

```ts
import { cli, command } from "clerc";

const clone = command("clone <repo> [dir]", {
  aliases: ["c"],
  description: "Clone a repository into a directory",
  flags: {
    depth: { type: Number, description: "Create a shallow clone" },
  },
  run(ctx) {
    ctx.args.repo;
    //       ^?
    ctx.args.dir;
    //       ^?
    ctx.log.info(`Cloning ${ctx.args.repo} into ${ctx.args.dir ?? "."}`);
  },
});

const app = cli({
  name: "git-lite",
  version: "1.0.0",
  commands: [clone],
});
```

## 单命令 CLI

对于没有子命令的工具（如 `curl` 或 `bumpp`），直接在 `cli(options)` 或 `cli(spec, options)` 中提供 `run`：

::: code-group

```ts [仅含选项]
import { cli } from "clerc";

const app = cli({
  name: "serve",
  version: "1.0.0",
  description: "Start a static file server",
  flags: {
    port: { type: Number, short: "p", default: 3000 },
  },
  run(ctx) {
    ctx.log.info(`Listening on http://localhost:${ctx.flags.port}`);
  },
});
```

```ts [带位置参数]
import { cli } from "clerc";

const app = cli("[files...]", {
  name: "bumpp",
  version: "1.0.0",
  description: "Bump package versions",
  flags: {
    yes: { type: Boolean, short: "y" },
  },
  run(ctx) {
    ctx.args.files;
    //       ^?
  },
});
```

:::

## 隐藏命令、动态帮助与按需加载

- **隐藏命令（`hidden: true`）**：从 `--help`、拼写建议、Shell 补全与 MCP 工具中隐藏（除非显式配置 `meta.mcp.enabled: true`），但仍可直接调用。
- **动态 `examples` 与 `notes`**：支持静态数组，或接收 `CliMeta`（`name`、`version`、`description`）的同步/异步函数 `(meta) => [...]`。
- **按需加载**：在 `async run(ctx)` 中用 `await import(...)` 动态加载重型依赖，使其仅在执行该命令时加载：

```ts
import { command } from "clerc";

// ---cut---
const analyze = command("analyze <entry>", {
  description: "Analyze bundle size",
  examples: (meta) => [
    [`$ ${meta.name} analyze src/index.ts`, "Inspect entry"],
  ],
  async run(ctx) {
    const { runBundleAnalysis } = await import("./commands/analyze.js");
    await runBundleAnalysis(ctx);
  },
});
```

## 弃用命令

设置 `deprecated: true` 或迁移说明。Clerc 会在 `--help` 中标记弃用，并在调用时向 `stderr` 输出警告（当 `ctx.log.level` 为 `"error"` 或 `"silent"` 时静音）：

```ts
import { command } from "clerc";

// ---cut---
const initLegacy = command("init-legacy", {
  deprecated: "use 'acme create' instead",
  run() {},
});
```

<CliPlayground demo="commands/deprecated" />

::: tip 延伸阅读

- 多级子命令、命名空间与默认子命令：[子命令](/zh/guide/commands/subcommands)
- 向子进程透传选项与参数：[参数透传](/zh/guide/commands/passthrough)
- 命令分组与中间件作用域：[作用域](/zh/guide/middleware/scoping)
  :::
