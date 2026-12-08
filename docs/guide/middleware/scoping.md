---
title: Scoping
---

# Scoping

Use `use()` and `group()` to scope middlewares and organize commands, and write plain factory functions returning a `Middleware`, `Command`, or `Command[]` to share capabilities across CLIs.

| Pattern            | Returns                | Examples                                          | Mounted via                               |
| ------------------ | ---------------------- | ------------------------------------------------- | ----------------------------------------- |
| Middleware factory | `Middleware<F, S>`     | `verbosity()`, `withAuth()`, `updateNotifier()`   | `cli({ use: [...] })` or `use(mw, cmds)`  |
| Command / bundle   | `Command \| Command[]` | `mcp()`, `completions()`, feature command modules | `commands: [...]` or `group(title, cmds)` |

## Scoping with `use()` and `group()`

Use `use(middlewares, commands)` to attach shared flags, `setup` state, hooks, and `onError` handlers to a specific subset of commands, and `group(title, commands)` to organize them in `--help`.

Return `middleware({ ... })` from a factory function and let TypeScript infer the return type so flag and `ctx.state` types carry through:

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

- `commands` flattens nested arrays automatically, so `group(...)` and `use(...)` nest directly.
- `use(auth, [whoami])` scopes `--token` and `ctx.state.user` to `whoami` only; `ping` is unaffected.
- Passing the same `auth` instance to both `whoami`'s `use: [auth]` and `use(auth, [whoami])` runs it once.

<CliPlayground demo="composition/authPluginDemo" />
