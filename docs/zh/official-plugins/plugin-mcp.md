---
title: "@clerc/plugin-mcp"
---

# @clerc/plugin-mcp

将任意 Clerc CLI 暴露为 **Model Context Protocol (MCP)** 服务器，支持 stdio 与 Streamable HTTP 传输。所有可执行命令都会转为带类型校验的 MCP 工具，让 Claude Code、Cursor、Claude Desktop 等 AI 客户端通过完整的 CLI 解析、校验与中间件链路直接调用。

## 安装

::: code-group

```sh [pnpm]
pnpm add @clerc/plugin-mcp
```

```sh [npm]
npm install @clerc/plugin-mcp
```

:::

## 用法

直接将 `mcp()` 加入 `commands: [...]`：

```ts
import { mcp } from "@clerc/plugin-mcp";
import { Types, cli, command } from "clerc";

const deploy = command("deploy <env>", {
  description: "部署服务到指定环境",
  args: {
    env: {
      type: Types.Enum("staging", "prod"),
      description: "目标环境",
    },
  },
  flags: {
    dryRun: { type: Boolean, description: "仅预览不实际发布" },
  },
  meta: {
    mcp: {
      destructive: true,
    },
  },
  run(ctx) {
    ctx.log.success(`Deployed ${ctx.args.env}`);
  },
});

const status = command("status", {
  description: "检查集群健康状态",
  meta: {
    mcp: { readOnly: true, idempotent: true },
  },
  run(ctx) {
    ctx.terminal.stdout("healthy");
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  description: "管理 Acme 部署与数据库",
  commands: [deploy, status, mcp()],
});

await app.runMain();
```

运行 `acme mcp` 即可启动 stdio 服务；运行 `acme mcp --print-config` 可直接输出客户端配置 JSON：

```json
{
  "mcpServers": {
    "acme": {
      "command": "/usr/local/bin/node",
      "args": ["/path/to/acme.js", "mcp"]
    }
  }
}
```

### `mcp` 子命令选项

| 选项             | 类型      | 默认值  | 说明                                                          |
| ---------------- | --------- | ------- | ------------------------------------------------------------- |
| `--http`         | `boolean` | `false` | 改用 Streamable HTTP 在 `127.0.0.1` 提供服务（路径 `/mcp`）。 |
| `--port`         | `number`  | `3000`  | `--http` 模式监听的端口。                                     |
| `--cwd`          | `string`  | —       | 执行命令时的工作目录。                                        |
| `--include`      | `string`  | —       | 仅暴露指定命令及其子命令（逗号分隔或多次传入）。              |
| `--exclude`      | `string`  | —       | 隐藏指定命令及其子命令（逗号分隔或多次传入）。                |
| `--read-only`    | `boolean` | `false` | 仅暴露标记了 `meta.mcp.readOnly: true` 的命令。               |
| `--print-config` | `boolean` | `false` | 打印可直接粘贴到 MCP 客户端的 JSON 配置并退出。               |

## `McpOptions` 配置项

| 配置项         | 类型                                                            | 默认值                            | 说明                                                                                |
| -------------- | --------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------- |
| `instructions` | `string \| ((model: CliModel) => string)`                       | `model.meta.description`          | 初始化时发送给 MCP 客户端的服务使用说明。                                           |
| `exclude`      | `readonly string[]`                                             | `[]`                              | 要隐藏的命令名称或路径（同时会隐藏其子命令）。                                      |
| `globalFlags`  | `boolean`                                                       | `true`                            | 是否在各工具的输入 Schema 中包含全局选项。                                          |
| `execute`      | `"spawn" \| "inline" \| Runner`                                 | `"spawn"`                         | 命令执行方式：默认子进程（`"spawn"`）、进程内（`"inline"`）或自定义 `Runner` 函数。 |
| `bin`          | `readonly string[]`                                             | 当前运行时、`execArgv` 与入口脚本 | `"spawn"` 模式启动子进程及 `--print-config` 输出使用的命令。                        |
| `env`          | `Readonly<Record<string, string>>`                              | `{}`                              | 合并到 `"spawn"` 子进程的额外环境变量（默认注入 `CLERC_MCP=1`、`NO_COLOR=1`）。     |
| `maxOutput`    | `number`                                                        | `50_000`                          | 每次工具调用返回的最大字符数，超出时自动截断。                                      |
| `setup`        | `(server: McpServer, model: CliModel) => void \| Promise<void>` | —                                 | 接收底层 `McpServer` 与 `CliModel`，用于注册额外的工具、资源或提示词。              |

## `meta.mcp` 注解与字段定制

引入 `@clerc/plugin-mcp` 后会自动为 `CommandCustomMeta`、`FlagCustomMeta` 与 `ArgCustomMeta` 扩展强类型的 `meta.mcp` 配置。内置命令与 `hidden: true` 的命令默认不暴露，除非显式设置 `meta.mcp.enabled: true`。

### 命令配置（`CommandCustomMeta.mcp`）

| 字段          | 类型                      | 说明                                                        |
| ------------- | ------------------------- | ----------------------------------------------------------- |
| `enabled`     | `boolean`                 | 设为 `false` 排除公开命令，或设为 `true` 强制暴露隐藏命令。 |
| `name`        | `string`                  | 自定义 MCP 工具名称（默认将子命令路径以 `_` 拼接）。        |
| `description` | `string`                  | 覆盖展示给客户端的工具描述。                                |
| `readOnly`    | `boolean`                 | 对应 MCP `annotations.readOnlyHint`。                       |
| `destructive` | `boolean`                 | 对应 MCP `annotations.destructiveHint`。                    |
| `idempotent`  | `boolean`                 | 对应 MCP `annotations.idempotentHint`。                     |
| `openWorld`   | `boolean`                 | 对应 MCP `annotations.openWorldHint`。                      |
| `meta`        | `Record<string, unknown>` | 透传到已注册 MCP 工具的 `_meta` 字段。                      |

### 选项与参数配置（`FlagCustomMeta.mcp` / `ArgCustomMeta.mcp`）

| 字段      | 类型      | 说明                                          |
| --------- | --------- | --------------------------------------------- |
| `enabled` | `boolean` | 设为 `false` 将该选项或参数从工具输入中隐藏。 |
| `schema`  | `ZodType` | 为该字段指定自定义 Zod Schema。               |

```ts no-twoslash
import { mcp } from "@clerc/plugin-mcp";
import { cli, command } from "clerc";
import * as z from "zod";

const deploy = command("deploy <env>", {
  description: "部署应用",
  args: {
    env: {
      meta: { mcp: { schema: z.enum(["staging", "production"]) } },
    },
  },
  flags: {
    token: {
      type: String,
      meta: { mcp: { enabled: false } },
    },
  },
  meta: {
    mcp: {
      name: "deploy_app",
      description: "在构建完成后部署应用。",
      destructive: true,
    },
  },
  run() {},
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  commands: [deploy, mcp()],
});
```
