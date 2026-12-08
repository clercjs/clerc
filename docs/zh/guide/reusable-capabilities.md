---
title: 可复用能力
---

# 可复用能力

在 Clerc 中，可复用能力就是返回 **`Middleware`**、**`Command`** 或 **`Command[]`** 的普通函数：

| 形态          | 返回值                 | 示例                                     | 挂载方式                                  |
| ------------- | ---------------------- | ---------------------------------------- | ----------------------------------------- |
| 中间件工厂    | `Middleware<F, S>`     | `withAuth()`、`updateNotifier()`         | `cli({ use: [...] })` 或 `use(mw, cmds)`  |
| 命令 / 命令集 | `Command \| Command[]` | `mcp()`、`completions()`、业务子命令模块 | `commands: [...]` 或 `group(title, cmds)` |

## 局部挂载的可复用中间件

编写返回 `middleware({ ... })` 的工厂函数，交由 TypeScript 自动推导返回类型，从而完整保留选项和 `ctx.state` 类型。既可挂在根 `cli({ use })` 上，也可用 `use(mw, commands)` 仅作用于部分命令：

```ts
import { cli, command, group, middleware, use } from "clerc";

export const withAuth = (defaultRole = "viewer") =>
  middleware({
    flags: {
      token: {
        type: String,
        env: "ACME_TOKEN",
        description: "API authentication token",
      },
    },
    setup(ctx) {
      const user = ctx.flags.token
        ? { name: "ray", role: "admin" as const }
        : { name: "guest", role: defaultRole };

      return { user };
    },
  });

const auth = withAuth();

const whoami = command("whoami", {
  use: [auth],
  run(ctx) {
    ctx.flags.token;
    //        ^?
    ctx.state.user;
    //        ^?
    ctx.log.info(`${ctx.state.user.name} (${ctx.state.user.role})`);
  },
});

const ping = command("ping", {
  run(ctx) {
    ctx.log.success("pong");
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  commands: [group("Account", use(auth, [whoami])), ping],
});
```

`use(auth, [whoami])` 只把 `--token` 和 `ctx.state.user` 挂载到 `whoami`，`ping` 不受影响。同一个 `auth` 实例同时出现在 `whoami` 的 `use: [auth]` 和外层 `use(auth, [whoami])` 时，运行期只执行一次。

<CliPlayground demo="reusable-capabilities/authPluginDemo" />

## `meta` 元数据扩充

命令、选项和参数都支持开放的 `meta` 字段，供中间件或外部工具读取（例如 `@clerc/plugin-mcp` 的 `meta.mcp`）。

扩充 `CommandCustomMeta`、`FlagCustomMeta` 或 `ArgCustomMeta` 即可为 `meta` 获得类型检查与自动补全：

```ts
import { cli, command, middleware } from "clerc";

declare module "clerc" {
  interface CommandCustomMeta {
    readonly permissions?: readonly ("read" | "write" | "admin")[];
  }
}

const withRbac = middleware(async (ctx, next) => {
  const required = ctx.command.meta?.permissions;
  if (required?.includes("admin")) {
    ctx.log.debug("Checking admin permission...");
  }
  await next();
});

const nuke = command("nuke", {
  meta: { permissions: ["admin"] },
  run() {},
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withRbac],
  commands: [nuke],
});
```

<CliPlayground demo="reusable-capabilities/rbacMetaDemo" />
