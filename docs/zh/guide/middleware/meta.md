---
title: 元数据
---

# 元数据（`meta`）

命令、选项和参数都支持开放的 `meta` 字段，供中间件或外部工具读取（例如 `@clerc/plugin-mcp` 的 `meta.mcp` 与 `@clerc/plugin-prompts` 的 `meta.prompt`）。

## 扩充 `meta` 类型

在 `"clerc"` 模块上扩充 `CommandCustomMeta`、`FlagCustomMeta` 或 `ArgCustomMeta`，即可为 `meta` 获得类型检查与自动补全：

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

| 扩充接口            | 挂载位置      | 读取方式                        |
| ------------------- | ------------- | ------------------------------- |
| `CommandCustomMeta` | `command()`   | `ctx.command.meta`              |
| `FlagCustomMeta`    | `FlagOptions` | `ctx.descriptors.flags[i].meta` |
| `ArgCustomMeta`     | `ArgOptions`  | `ctx.descriptors.args[i].meta`  |
