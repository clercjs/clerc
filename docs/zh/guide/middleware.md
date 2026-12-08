---
title: 中间件
---

# 中间件

中间件包裹命令执行，可同时组合共享选项、校验规则、错误处理器与强类型 `ctx.state`。

::: info 执行时机
中间件在命令匹配且参数校验通过后运行，内置的 `--help` 和 `--version` 会跳过中间件。
:::

## 函数形式

直接向 `middleware()` 传入 `(ctx, next) => ...`。用 `try / finally` 包裹 `await next()` 以执行收尾逻辑：

```ts
import { cli, middleware } from "clerc";

const withTiming = middleware(async (ctx, next) => {
  const start = performance.now();
  try {
    await next();
  } finally {
    const ms = (performance.now() - start).toFixed(1);
    ctx.log.debug(`${ctx.calledAs} completed in ${ms}ms`);
  }
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withTiming],
});
```

## 通过 `setup` 与 `run` 注入 `ctx.state`

中间件注入的数据统一放在 `ctx.state` 上。使用对象形式 `middleware({ use, flags, resolve, check, onError, setup, run })` 时，`setup(ctx)` 返回要合并到 `ctx.state` 的对象；同一个中间件自身的 `run(ctx, next)` 以及下游中间件和命令都会自动获得推导出的 `ctx.state` 类型：

```ts
import { cli, command, middleware } from "clerc";

const withDb = middleware({
  flags: {
    config: { type: String, default: "acme.json" },
  },
  async setup(ctx) {
    const db = {
      url: `sqlite://${ctx.flags.config}`,
      query: async (sql: string) => [{ id: 1, sql }],
      close: async () => {},
    };

    return { db };
  },
  async run(ctx, next) {
    try {
      await next();
    } finally {
      await ctx.state.db.close();
    }
  },
});

const users = command("users", {
  use: [withDb],
  async run(ctx) {
    ctx.state.db;
    //        ^?
    const rows = await ctx.state.db.query("SELECT * FROM users");
    ctx.log.info(`Loaded ${rows.length} rows`);
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withDb],
  commands: [users],
});
```

<CliPlayground demo="middleware/onionState" />

## 内置 `verbosity()` 中间件

`clerc` 内置了 `verbosity(options?)` 中间件，用于注册 `-q, --quiet` 与 `-v, --verbose` 选项并按需调整 `ctx.log.level`：

```ts
import { cli, verbosity } from "clerc";

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [verbosity({ quietLevel: "error", verboseLevel: "debug" })],
});
```

完整选项与交互演示见 [日志级别与 `verbosity()`](/zh/guide/ui#日志级别与-verbosity)。

## 执行顺序与去重

1. **依赖优先**：若中间件 `B` 声明了 `use: [A]`，`A` 先于 `B` 执行。
2. **同实例只执行一次**：同时在 `command("users", { use: [withDb] })`（用于静态类型推导）和外层 `use(withDb, [users])` 或 `cli({ use: [withDb] })` 中引用同一个 `withDb`，运行期只执行一次。
3. **外层包裹内层**：在 `use: [first, second]` 中，`first` 先进入，并在 `second` 的 `finally` 结束后收尾。可将 `updateNotifier()` 等外层中间件放在 `cli({ use: [updateNotifier(), ...] })` 首位。

## 模块类型扩充（`CustomState`）

编写需要读取全局约定状态的工具函数时，可扩充 `"clerc"` 的 `CustomState` 接口：

```ts
declare module "clerc" {
  interface CustomState {
    readonly requestId?: string;
  }
}
```

## 校验前的值回填（`resolve`）

在 `middleware({ resolve(ctx) })` 中可以从外部来源（如配置文件或交互式提问）补齐未提供的参数和选项。该钩子在 CLI 和环境变量解析之后、默认值和校验之前运行，优先级为 `CLI > env > resolve 钩子（按注册顺序）> default`，并可通过 `ctx.validateFlag` 与 `ctx.validateArg` 按命令 Schema 校验候选值：

```ts
import { readFile } from "node:fs/promises";

import { ClercError, cli, command, middleware } from "clerc";

const withConfigFile = middleware({
  flags: {
    config: { type: String, default: "acme.json" },
  },
  async resolve(ctx) {
    const file = ctx.flags.config ?? "acme.json";
    const data = JSON.parse(await readFile(file, "utf8")) as Record<
      string,
      unknown
    >;

    const flags: Record<string, unknown> = {};
    for (const desc of ctx.descriptors.flags) {
      if (ctx.provided.flags.has(desc.name) || !(desc.name in data)) {
        continue;
      }
      const check = await ctx.validateFlag(desc.name, data[desc.name]);
      if (!check.ok) {
        throw new ClercError(
          `invalid '${desc.name}' in ${file}: ${check.message}`,
        );
      }
      flags[desc.name] = check.value;
    }

    return { flags };
  },
});

const serve = command("serve", {
  flags: {
    port: { type: Number, default: 3000 },
  },
  run(ctx) {
    ctx.log.info(`Listening on ${ctx.flags.port}`);
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withConfigFile],
  commands: [serve],
});
```
