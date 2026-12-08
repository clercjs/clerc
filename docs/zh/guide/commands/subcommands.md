---
title: 子命令
---

# 子命令

在父命令的 `commands: [...]` 中嵌套子命令以构建命令树和命名空间，或通过 `default` 指定未传子命令时的默认目标。

## 命名空间与多级子命令

既无 `run` 也无 `default` 的父命令充当**命名空间**：运行 `acme db` 会显示 `db` 的帮助，输错 `acme db migrat` 会建议 `db migrate`：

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

- 单词别名注册在父命名空间下（如 `acme db m`）。
- 多词别名从根路径注册（如 `aliases: ["db m"]`）。
- 全局或父级选项写在子命令之前或之后都有效：`acme -v db migrate` 与 `acme db migrate -v` 等价。

<CliPlayground demo="commands/subcommands" />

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
