---
title: "@clerc/plugin-mcp"
---

# @clerc/plugin-mcp

Exposes any Clerc CLI as a **Model Context Protocol (MCP)** server over stdio or Streamable HTTP. Every runnable command becomes a typed MCP tool that AI clients (Claude Code, Cursor, Claude Desktop, etc.) can invoke through your full CLI parser, validation, and middleware pipeline.

## Installation

::: code-group

```sh [pnpm]
pnpm add @clerc/plugin-mcp
```

```sh [npm]
npm install @clerc/plugin-mcp
```

:::

## Usage

Add `mcp()` directly to `commands: [...]`:

```ts
import { mcp } from "@clerc/plugin-mcp";
import { Types, cli, command } from "clerc";

const deploy = command("deploy <env>", {
  description: "Deploy service to target environment",
  args: {
    env: {
      type: Types.Enum("staging", "prod"),
      description: "Target environment",
    },
  },
  flags: {
    dryRun: { type: Boolean, description: "Preview without deploying" },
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
  description: "Check cluster health",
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
  description: "Manage Acme deployments and databases",
  commands: [deploy, status, mcp()],
});

await app.runMain();
```

Run `acme mcp` to start over stdio, or print a ready-to-paste client configuration with `acme mcp --print-config`:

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

### CLI Flags on `mcp`

| Flag             | Type      | Default | Description                                                    |
| ---------------- | --------- | ------- | -------------------------------------------------------------- |
| `--http`         | `boolean` | `false` | Serve over Streamable HTTP on `127.0.0.1` instead of stdio.    |
| `--port`         | `number`  | `3000`  | Port to listen on when `--http` is enabled (`/mcp`).           |
| `--cwd`          | `string`  | —       | Working directory for running commands.                        |
| `--include`      | `string`  | —       | Comma-separated command names/paths to expose (and subtrees).  |
| `--exclude`      | `string`  | —       | Comma-separated command names/paths to hide (and subtrees).    |
| `--read-only`    | `boolean` | `false` | Expose only commands annotated with `meta.mcp.readOnly: true`. |
| `--print-config` | `boolean` | `false` | Print the MCP client configuration JSON and exit.              |

## `McpOptions` Reference

| Option         | Type                                                            | Default                                 | Description                                                                                        |
| -------------- | --------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `instructions` | `string \| ((model: CliModel) => string)`                       | `model.meta.description`                | Server instructions sent to MCP clients during initialization.                                     |
| `exclude`      | `readonly string[]`                                             | `[]`                                    | Commands to hide (a name also hides its subcommands).                                              |
| `globalFlags`  | `boolean`                                                       | `true`                                  | Include global flags in each tool's input schema.                                                  |
| `execute`      | `"spawn" \| "inline" \| Runner`                                 | `"spawn"`                               | Execution mode: child process (`"spawn"`), in-process (`"inline"`), or a custom `Runner` function. |
| `bin`          | `readonly string[]`                                             | Current runtime, `execArgv`, and script | Command used to launch the CLI when `execute` is `"spawn"` and by `--print-config`.                |
| `env`          | `Readonly<Record<string, string>>`                              | `{}`                                    | Extra environment variables merged into spawned child processes (`CLERC_MCP=1`, `NO_COLOR=1`).     |
| `maxOutput`    | `number`                                                        | `50_000`                                | Maximum number of characters returned per tool call before truncation.                             |
| `setup`        | `(server: McpServer, model: CliModel) => void \| Promise<void>` | —                                       | Hook receiving the underlying `McpServer` and `CliModel` to register prompts, resources, or tools. |

## `meta.mcp` Annotations and Field Overrides

Importing `@clerc/plugin-mcp` augments `CommandCustomMeta`, `FlagCustomMeta`, and `ArgCustomMeta` with typed `meta.mcp` options. Built-in commands and `hidden: true` commands stay hidden unless `meta.mcp.enabled: true` is set.

### Command Options (`CommandCustomMeta.mcp`)

| Field         | Type                      | Description                                                            |
| ------------- | ------------------------- | ---------------------------------------------------------------------- |
| `enabled`     | `boolean`                 | Set `false` to hide a command, or `true` to expose a `hidden` command. |
| `name`        | `string`                  | Custom MCP tool name (defaults to subcommand path joined with `_`).    |
| `description` | `string`                  | Override the tool description shown to the client.                     |
| `readOnly`    | `boolean`                 | Sets MCP `annotations.readOnlyHint`.                                   |
| `destructive` | `boolean`                 | Sets MCP `annotations.destructiveHint`.                                |
| `idempotent`  | `boolean`                 | Sets MCP `annotations.idempotentHint`.                                 |
| `openWorld`   | `boolean`                 | Sets MCP `annotations.openWorldHint`.                                  |
| `meta`        | `Record<string, unknown>` | Custom `_meta` payload attached to the registered MCP tool.            |

### Flag and Argument Options (`FlagCustomMeta.mcp` / `ArgCustomMeta.mcp`)

| Field     | Type      | Description                                                |
| --------- | --------- | ---------------------------------------------------------- |
| `enabled` | `boolean` | Set `false` to omit the flag or argument from tool inputs. |
| `schema`  | `ZodType` | Provide a custom Zod schema for the MCP tool field.        |

```ts no-twoslash
import { mcp } from "@clerc/plugin-mcp";
import { cli, command } from "clerc";
import * as z from "zod";

const deploy = command("deploy <env>", {
  description: "Deploy application",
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
      description: "Deploy the app after building it.",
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
