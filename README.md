![Clerc Card](.github/assets/ClercCard.png)

<p align="center">
  <a target="_blank" href="https://clerc.so1ve.dev" noreferrer noopener>Clerc</a> is a typed CLI framework for Node.js 24+ (ESM).
</p>

<div align="center">

[![Version](https://img.shields.io/npm/v/clerc.svg)](https://npmjs.org/package/clerc)
[![CI](https://github.com/clercjs/clerc/actions/workflows/conventional-ci.yml/badge.svg)](https://github.com/clercjs/clerc/actions/workflows/conventional-ci.yml)
[![Downloads/week](https://img.shields.io/npm/dw/clerc.svg)](https://npmjs.org/package/clerc)
[![License](https://img.shields.io/npm/l/clerc.svg)](https://github.com/clercjs/clerc/blob/main/package.json)

</div>

<hr/>

- Infers `ctx.args` and `ctx.flags` from command signatures (`"deploy <env> [region] -- [extra...]"`) and flag constraints (`oneOf`, `exclusive`, `together`, `atLeastOne`).
- Composes commands, shared flags, and typed `ctx.state` with plain functions (`cli`, `command`, `middleware`, `group`, `use`).
- Accepts built-in `Types.*` or any [Standard Schema v1](https://standardschema.dev) validator (Zod, Valibot, ArkType).
- Includes aligned `--help` output, typo suggestions, a structured logger, and `@clack/core`-based prompts (`clerc/prompts`).
- Runs in memory via `app.run(argv, { terminal: createMemoryTerminal() })` without mutating globals or calling `process.exit()`.

## Quick Start

```sh
pnpm add clerc
```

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
    // ctx.args.env    -> "staging" | "prod"
    // ctx.args.region -> string
    // ctx.flags.port  -> number
    ctx.log.step(
      `Deploying to ${ctx.args.env} (${ctx.args.region})`,
      `port=${ctx.flags.port}`,
    );

    if (ctx.flags.dryRun) {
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

`acme deploy --help`:

```text
acme deploy v2.0.0  alias: d
Deploy service to target environment

USAGE
  acme deploy [options] <env> [region]

ARGUMENTS
  <env>                    Target environment  [staging|prod]
  [region]                 Cloud region  [default: us-east-1]

OPTIONS
  -p, --port <1..65535>    Server port  [default: 3000] [env: PORT]
  -n, --dry-run            Preview without deploying

GLOBAL OPTIONS
  -q, --quiet              Suppress non-error output
  -v, --verbose            Enable verbose debug logging
  -h, --help               Show help
```

`acme deply`:

```text
error unknown command 'deply'

  tip a similar command exists: 'deploy'

      For more information, try 'acme --help'.
```

## Middleware, Constraints, and Plugins

```ts
import { completions } from "@clerc/plugin-completions";
import { mcp } from "@clerc/plugin-mcp";
import { cli, command, group, middleware, oneOf, use } from "clerc";

const withDb = middleware({
  flags: [
    {
      databaseUrl: {
        type: String,
        env: "DATABASE_URL",
        default: "sqlite://local.db",
      },
    },
    oneOf(
      { token: { type: String, required: true, env: "ACME_TOKEN" } },
      { tokenFile: { type: String, required: true, env: "ACME_TOKEN_FILE" } },
    ),
  ],
  async setup(ctx) {
    const auth = ctx.flags.token ?? (await readTokenFile(ctx.flags.tokenFile));
    const db = await connectDb(ctx.flags.databaseUrl, auth);

    return { db };
  },
  async run(ctx, next) {
    try {
      await next();
    } finally {
      await ctx.state.db.close();
    }
  },
});

const listUsers = command("users list", {
  use: [withDb],
  meta: { mcp: { readOnly: true } },
  async run(ctx) {
    const users = await ctx.state.db.query("SELECT id, email FROM users");
    ctx.log.info(`Found ${users.length} users`);
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  commands: [group("Admin", use(withDb, [listUsers])), completions(), mcp()],
});
```

## Testing

```ts
import { createMemoryTerminal } from "clerc";
import { expect, test } from "vitest";

test("previews staging deploy", async () => {
  const terminal = createMemoryTerminal({ env: { PORT: "8080" } });
  const result = await app.run(["deploy", "staging", "-n"], { terminal });

  expect(result.ok).toBe(true);
  expect(terminal.stdoutText()).toContain("port=8080");
});
```

## Packages

| Package                                                              | Description                                                                       |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [`clerc`](./packages/clerc)                                          | Core framework: parser, commands, middleware, constraints, help, and diagnostics. |
| [`@clerc/ui`](./packages/ui)                                         | Terminal UI: aligned logger, callout boxes, spinners, and interactive prompts.    |
| [`@clerc/theme`](./packages/theme)                                   | Semantic ANSI theme and terminal color/Unicode detection.                         |
| [`@clerc/docgen`](./packages/docgen)                                 | Generate `man(7)` pages and Markdown documentation from a CLI model.              |
| [`@clerc/plugin-completions`](./packages/plugin-completions)         | Tab completion scripts for Bash, Zsh, Fish, and PowerShell.                       |
| [`@clerc/plugin-mcp`](./packages/plugin-mcp)                         | Expose CLI commands as MCP tools over stdio or Streamable HTTP.                   |
| [`@clerc/plugin-prompts`](./packages/plugin-prompts)                 | Prompt for missing required arguments and flags in interactive TTYs.              |
| [`@clerc/plugin-update-notifier`](./packages/plugin-update-notifier) | Background npm update checker middleware and banner renderer.                     |

## Documentation

- [clerc.so1ve.dev](https://clerc.so1ve.dev)
- Examples: [`acme`](./examples/acme) · [`logger`](./examples/logger) · [`bumpp`](./examples/bumpp) · [`greeting`](./examples/greeting)

## License

[MIT](./LICENSE). Made by [Ray](https://github.com/so1ve).
