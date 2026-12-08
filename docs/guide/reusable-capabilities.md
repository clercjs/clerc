---
title: Reusable Capabilities
---

# Reusable Capabilities

Reusable capabilities in Clerc are plain functions that return a **`Middleware`**, a **`Command`**, or **`Command[]`**:

| Pattern            | Returns                | Examples                                          | Mounted via                               |
| ------------------ | ---------------------- | ------------------------------------------------- | ----------------------------------------- |
| Middleware factory | `Middleware<F, S>`     | `withAuth()`, `updateNotifier()`                  | `cli({ use: [...] })` or `use(mw, cmds)`  |
| Command / bundle   | `Command \| Command[]` | `mcp()`, `completions()`, feature command modules | `commands: [...]` or `group(title, cmds)` |

## Scoped Reusable Middlewares

Return `middleware({ ... })` from a factory function and let TypeScript infer the return type so flag and `ctx.state` types carry through. Mount it globally on `cli({ use })` or scope it to specific commands with `use(mw, commands)`:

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

`use(auth, [whoami])` scopes `--token` and `ctx.state.user` to `whoami` only; `ping` is unaffected. Passing the same `auth` instance to both `whoami`'s `use: [auth]` and `use(auth, [whoami])` runs it once.

<CliPlayground demo="reusable-capabilities/authPluginDemo" />

## Typed `meta` Augmentation

Commands, flags, and arguments accept an open `meta` object for per-item metadata read by middlewares or tools (such as `meta.mcp` in `@clerc/plugin-mcp`).

Augment `CommandCustomMeta`, `FlagCustomMeta`, or `ArgCustomMeta` to get type checking and autocomplete inside `meta`:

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
