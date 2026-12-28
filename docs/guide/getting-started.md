---
title: Getting Started
---

# Getting Started

Clerc is a typed CLI framework for Node.js. `--help`, `--version`, strict flag checking, typo suggestions, and a terminal logger are built in.

## Installation

::: code-group

```sh [pnpm]
pnpm add clerc
```

```sh [npm]
npm install clerc
```

```sh [yarn]
yarn add clerc
```

:::

## Your First CLI

Create `cli.ts`:

```ts
import { Types, cli, command } from "clerc";

const deploy = command("deploy <env> [region]", {
  aliases: "d",
  description: "Deploy service to target environment",
  args: {
    env: {
      type: Types.Enum("staging", "prod"),
      description: "Target environment",
    },
    region: {
      default: "us-east-1",
      description: "Cloud region",
    },
  },
  flags: {
    port: {
      type: Types.Integer({ min: 1, max: 65_535 }),
      short: "p",
      default: 3000,
      env: "PORT",
      description: "Server port",
    },
    dryRun: {
      type: Boolean,
      short: "n",
      description: "Preview without deploying",
    },
  },
  run(ctx) {
    const { env, region } = ctx.args;
    //      ^?
    const { port, dryRun } = ctx.flags;
    //      ^?

    ctx.log.step(`Deploying to ${env} (${region})`, `port=${port}`);
    if (dryRun) {
      ctx.log.box.info("Dry run", "No remote resources were modified.");
    } else {
      ctx.log.success("Deployment complete");
    }
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  description: "Build and deploy TypeScript services",
  commands: [deploy],
});

await app.runMain();
```

Hover over `env`, `region`, `port`, or `dryRun` to inspect the types inferred from the command signature and flag definitions.

Run it:

<TerminalWindow command="node cli.ts deploy prod -p 8080 -n" :lines='[" {brand:step} {bold:Deploying to prod (us-east-1)}","      {faint:│} {muted:port=8080}"," {cyan:info} {faint:╭─} {bold:Dry run} {faint:───────────────────────────────╮}","      {faint:│}  {muted:No remote resources were modified.}     {faint:│}","      {faint:╰─────────────────────────────────────────╯}"]' />

## Try It Live

<CliPlayground demo="getting-started" variant="compact" />

## `runMain()` vs `run()`

| Method                         | Behavior                                                                      | Best for                                      |
| ------------------------------ | ----------------------------------------------------------------------------- | --------------------------------------------- |
| `await app.runMain()`          | Reads `process.argv`, prints diagnostics on failure, sets `process.exitCode`. | Your CLI entry file (`bin`).                  |
| `await app.run(argv, options)` | Runs with an explicit `argv` and optional `terminal`; returns the result.     | Unit tests, sub-invocations, and MCP servers. |

## Packages

| Package                                                             | Purpose                                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `clerc`                                                             | Core CLI framework: commands, flags, args, schemas, help, diagnostics, and terminal UI.                            |
| [`@clerc/ui`](/guide/terminal/logger)                               | Standalone terminal UI package: logger, boxes, spinners, and prompts (re-exported by `clerc` and `clerc/prompts`). |
| [`@clerc/terminal`](/guide/context)                                 | Zero-dependency terminal streams, capability detection, and in-memory test terminal (re-exported by `clerc`).      |
| [`@clerc/theme`](/guide/terminal/themes)                            | Terminal color theme and styling helpers (re-exported by `clerc`).                                                 |
| [`@clerc/plugin-completions`](/packages/plugin-completions)         | Shell completions (`completions()`) for Bash, Zsh, Fish, and PowerShell.                                           |
| [`@clerc/plugin-mcp`](/packages/plugin-mcp)                         | Expose a CLI as a Model Context Protocol server (`mcp()`) over stdio or Streamable HTTP.                           |
| [`@clerc/plugin-update-notifier`](/packages/plugin-update-notifier) | Check npm for newer package versions (`updateNotifier()`).                                                         |
| [`@clerc/plugin-prompts`](/packages/plugin-prompts)                 | Prompt interactively for missing required args and flags (`fallbackPrompts()`).                                    |
| [`@clerc/docgen`](/packages/docgen)                                 | Generate Unix `man(7)` pages and Markdown reference docs from your CLI.                                            |
