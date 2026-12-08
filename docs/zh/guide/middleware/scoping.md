---
title: 作用域
---

# 作用域

使用 `use()` 与 `group()` 控制中间件的作用范围并组织命令分组；通过返回 `Middleware`、`Command` 或 `Command[]` 的普通工厂函数封装可复用能力。

| 形态          | 返回值                 | 示例                                            | 挂载方式                                  |
| ------------- | ---------------------- | ----------------------------------------------- | ----------------------------------------- |
| 中间件工厂    | `Middleware<F, S>`     | `verbosity()`、`withAuth()`、`updateNotifier()` | `cli({ use: [...] })` 或 `use(mw, cmds)`  |
| 命令 / 命令集 | `Command \| Command[]` | `mcp()`、`completions()`、业务子命令模块        | `commands: [...]` 或 `group(title, cmds)` |

## 使用 `use()` 与 `group()` 控制作用域

用 `use(middlewares, commands)` 为一组命令挂载共享选项、`setup` 状态、生命周期钩子与 `onError`，并用 `group(title, commands)` 在 `--help` 中分组。

编写返回 `middleware({ ... })` 的工厂函数，交由 TypeScript 自动推导返回类型即可保留完整的选项与 `ctx.state` 类型：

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

- `commands` 会自动拍平嵌套数组，`group(...)` 与 `use(...)` 可直接嵌套。
- `use(auth, [whoami])` 只把 `--token` 和 `ctx.state.user` 挂载到 `whoami`，`ping` 不受影响。
- 同一个 `auth` 实例同时出现在 `whoami` 的 `use: [auth]` 和外层 `use(auth, [whoami])` 时，运行期只执行一次。

<CliPlayground demo="composition/authPluginDemo" />
