![Clerc Card](.github/assets/ClercCard.png)

<p align="center">
  Typed CLI framework for Node.js 24+ (ESM). Define commands once for parsing, TypeScript types, help output, shell completions, and MCP.
</p>

<div align="center">

[![Version](https://img.shields.io/npm/v/clerc.svg)](https://npmjs.org/package/clerc)
[![CI](https://github.com/clercjs/clerc/actions/workflows/conventional-ci.yml/badge.svg)](https://github.com/clercjs/clerc/actions/workflows/conventional-ci.yml)
[![Downloads/week](https://img.shields.io/npm/dw/clerc.svg)](https://npmjs.org/package/clerc)
[![License](https://img.shields.io/npm/l/clerc.svg)](https://github.com/clercjs/clerc/blob/main/package.json)

<a href="https://clerc.so1ve.dev">Documentation</a> |
<a href="https://clerc.so1ve.dev/zh/">中文文档</a> |
<a href="./examples">Examples</a>

</div>

## Quick Start

```sh
pnpm add clerc
```

```ts
import { Types, cli, command } from "clerc";

const deploy = command("deploy <env> [region]", {
  description: "Deploy service to target environment",
  args: {
    env: Types.Enum("staging", "prod"),
    region: { default: "us-east-1" },
  },
  flags: {
    port: {
      type: Types.Integer({ min: 1, max: 65_535 }),
      short: "p",
      default: 3000,
    },
    dryRun: { type: Boolean, short: "n" },
  },
  run(ctx) {
    // ctx.args.env    -> "staging" | "prod"
    // ctx.args.region -> string
    // ctx.flags.port  -> number
    ctx.log.step(
      `Deploying to ${ctx.args.env} (${ctx.args.region})`,
      `port=${ctx.flags.port}`,
    );
    ctx.log.success(
      ctx.flags.dryRun ? "Dry run complete" : "Deployment complete",
    );
  },
});

await cli({ name: "acme", version: "2.0.0", commands: [deploy] }).runMain();
```

## Highlights

- **Typed commands and schemas**: Infer `ctx.args` and `ctx.flags` from route signatures, built-in `Types.*`, or any [Standard Schema v1](https://standardschema.dev) validator (Zod, Valibot, ArkType). ([Types](https://clerc.so1ve.dev/guide/types))
- **Flag constraints**: Compose `oneOf`, `exclusive`, `together`, `atLeastOne`, and cross-field `check()` with TypeScript union narrowing. ([Constraints](https://clerc.so1ve.dev/guide/constraints))
- **Composable middleware**: Scope shared flags, typed `ctx.state`, pre-validation `resolve()`, and typed `meta` with plain functions. ([Middleware](https://clerc.so1ve.dev/guide/middleware))
- **Built-in terminal UI**: Help output, typo suggestions, logger, callout boxes, spinners, themes, and interactive prompts (`clerc/prompts`). ([Terminal](https://clerc.so1ve.dev/guide/terminal/logger))
- **Completions, MCP, and docs**: Generate shell tab completions, expose commands as MCP tools, or emit `man(7)` and Markdown docs from one CLI definition. ([Packages](https://clerc.so1ve.dev/packages/plugin-completions))
- **In-memory testing**: Run and assert any command with `app.run()` and `createMemoryTerminal()`. ([Testing](https://clerc.so1ve.dev/guide/testing))

## Packages

| Package                                                              | Version                                                                                                                           | Description                                                                   |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`clerc`](./packages/clerc)                                          | [![npm](https://img.shields.io/npm/v/clerc.svg)](https://npmjs.org/package/clerc)                                                 | Core CLI framework: commands, flags, args, middleware, constraints, and help. |
| [`@clerc/ui`](./packages/ui)                                         | [![npm](https://img.shields.io/npm/v/@clerc/ui.svg)](https://npmjs.org/package/@clerc/ui)                                         | Terminal UI: logger, callout boxes, spinners, and interactive prompts.        |
| [`@clerc/terminal`](./packages/terminal)                             | [![npm](https://img.shields.io/npm/v/@clerc/terminal.svg)](https://npmjs.org/package/@clerc/terminal)                             | Terminal streams, capability detection, and in-memory test terminal.          |
| [`@clerc/theme`](./packages/theme)                                   | [![npm](https://img.shields.io/npm/v/@clerc/theme.svg)](https://npmjs.org/package/@clerc/theme)                                   | Terminal color theme and styling helpers.                                     |
| [`@clerc/docgen`](./packages/docgen)                                 | [![npm](https://img.shields.io/npm/v/@clerc/docgen.svg)](https://npmjs.org/package/@clerc/docgen)                                 | Generate `man(7)` pages and Markdown documentation from your CLI.             |
| [`@clerc/plugin-completions`](./packages/plugin-completions)         | [![npm](https://img.shields.io/npm/v/@clerc/plugin-completions.svg)](https://npmjs.org/package/@clerc/plugin-completions)         | Tab completion scripts for Bash, Zsh, Fish, and PowerShell.                   |
| [`@clerc/plugin-mcp`](./packages/plugin-mcp)                         | [![npm](https://img.shields.io/npm/v/@clerc/plugin-mcp.svg)](https://npmjs.org/package/@clerc/plugin-mcp)                         | Expose CLI commands as MCP tools over stdio or Streamable HTTP.               |
| [`@clerc/plugin-prompts`](./packages/plugin-prompts)                 | [![npm](https://img.shields.io/npm/v/@clerc/plugin-prompts.svg)](https://npmjs.org/package/@clerc/plugin-prompts)                 | Prompt for missing required arguments and flags in interactive TTYs.          |
| [`@clerc/plugin-update-notifier`](./packages/plugin-update-notifier) | [![npm](https://img.shields.io/npm/v/@clerc/plugin-update-notifier.svg)](https://npmjs.org/package/@clerc/plugin-update-notifier) | Check npm for newer package versions while commands run.                      |

## Documentation

Read the full guide with interactive terminal playgrounds at [clerc.so1ve.dev](https://clerc.so1ve.dev), or browse the runnable examples in [`examples/`](./examples) ([`acme`](./examples/acme), [`logger`](./examples/logger), [`bumpp`](./examples/bumpp), [`greeting`](./examples/greeting)).

## License

[MIT](./LICENSE). Made with ♥️ by [Ray](https://github.com/so1ve) & [Clerc Team](https://clerc.so1ve.dev/members).
