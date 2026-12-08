---
title: Metadata
---

# Metadata (`meta`)

Commands, flags, and arguments each accept an open `meta` object for declarative metadata consumed by middlewares or tools (such as `meta.mcp` in `@clerc/plugin-mcp` or `meta.prompt` in `@clerc/plugin-prompts`).

## Typed `meta` Augmentation

Augment `CommandCustomMeta`, `FlagCustomMeta`, or `ArgCustomMeta` on `"clerc"` to get type checking and autocomplete inside `meta`:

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

<CliPlayground demo="composition/rbacMetaDemo" />

| Augmentation Interface | Target        | Read via                        |
| ---------------------- | ------------- | ------------------------------- |
| `CommandCustomMeta`    | `command()`   | `ctx.command.meta`              |
| `FlagCustomMeta`       | `FlagOptions` | `ctx.descriptors.flags[i].meta` |
| `ArgCustomMeta`        | `ArgOptions`  | `ctx.descriptors.args[i].meta`  |
