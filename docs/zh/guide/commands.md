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

## 子命令与命名空间

在父命令的 `commands: [...]` 中嵌套子命令即可构建命令树。既无 `run` 也无 `default` 的父命令充当**命名空间**：运行 `acme db` 会显示 `db` 的帮助，输错 `acme db migrat` 会建议 `db migrate`。

```ts
import { cli, command } from "clerc";

const dbMigrate = command("migrate", {
  aliases: ["m", "db-migrate"],
  description: "Run pending migrations",
  run(ctx) {
    ctx.calledAs; // "db migrate" or "db m"
    ctx.commandPath; // ["db", "migrate"]
  },
});

const dbSeed = command("seed", {
  description: "Seed sample data",
  run(ctx) {
    ctx.log.success("Seeded database");
  },
});

const db = command("db", {
  description: "Database management commands",
  commands: [dbMigrate, dbSeed],
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  commands: [db],
});
```

单词别名注册在父命名空间下（如 `acme db m`），多词别名从根路径注册（如 `aliases: ["db m"]`）。全局或父级选项写在子命令**之前或之后**都有效：`acme --env prod db migrate` 与 `acme db migrate --env prod` 等价。

<CliPlayground demo="commands/subcommands" />

## 作用域与分组（`use` 与 `group`）

用 `use(middlewares, commands)` 为一组命令挂载中间件；搭配 `group(title, commands)` 在 `--help` 中按分组归类：

```ts
import { cli, command, group, middleware, use } from "clerc";

const withAuth = middleware({
  flags: { token: { type: String, required: true, env: "ACME_TOKEN" } },
  setup: (ctx) => ({ token: ctx.flags.token }),
});

const deploy = command("deploy", {
  use: [withAuth],
  run(ctx) {
    ctx.log.info(`Deploying with ${ctx.state.token}`);
  },
});

const serve = command("serve", {
  run(ctx) {
    ctx.log.info("Starting local server");
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  commands: [group("Admin", use(withAuth, [deploy])), group("Local", [serve])],
});
```

`commands` 会自动拍平嵌套数组，`group(...)` 与 `use(...)` 可以直接嵌套。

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

## 默认子命令（`default`）

像 `vite` 这样既有 `vite build` 子命令，又希望直接运行 `vite` 或 `vite ./my-app` 时默认执行 `dev` 的工具，可以把目标命令传给 `cli()` 或命名空间 `command()` 的 `default`：

```ts
import { cli, command } from "clerc";

const dev = command("dev [root]", {
  description: "Start dev server",
  flags: { port: { type: Number, short: "p", default: 5173 } },
  run(ctx) {
    ctx.log.info(`Serving ${ctx.args.root ?? "."} on ${ctx.flags.port}`);
  },
});

const build = command("build [root]", {
  description: "Build for production",
  run() {},
});

const app = cli({
  name: "vite",
  version: "1.0.0",
  commands: [dev, build],
  default: dev,
});
```

路由规则：

- `vite` 或 `vite -p 3000` 执行 `dev`。
- `vite --help` 显示根级帮助（在 `dev` 旁标注 `[default]`）；`vite --version` 显示版本号。
- 若默认命令声明了位置参数（如 `dev [root]`），`vite ./app` 会将 `./app` 转发给 `dev`。
- 若默认命令不接受位置参数，`vite biuld` 会抛出 `UnknownCommandError` 并提示 `'build'`。
- 若父命令自身有独立于子命令的参数签名（如 `pr [id]` 搭配 `pr ls`），直接在父命令上定义 `run`：`command("pr [id]", { commands: [prLs], run })`。

<CliPlayground demo="commands/defaultCommand" />

## 透传参数（`stopParsing`）

编写需要把后续选项原样交给子进程的包装命令时，配置 `stopParsing`。一旦触发，该 token 及之后的所有参数都会作为原始位置参数绑定到 `ctx.args`：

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

设置 `deprecated: true` 或迁移说明。Clerc 会在 `--help` 中标记弃用，并在调用时向 `stderr` 输出警告（`ctx.log.level` 为 `"error"` 或 `"silent"` 时静音）：

```ts
import { command } from "clerc";

// ---cut---
const initLegacy = command("init-legacy", {
  deprecated: "use 'acme create' instead",
  run() {},
});
```

<CliPlayground demo="commands/deprecated" />
