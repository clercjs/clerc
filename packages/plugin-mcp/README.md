# @clerc/plugin-mcp

Expose your [Clerc](https://clerc.so1ve.dev) CLI as a Model Context Protocol (MCP) server over stdio or Streamable HTTP.

## Installation

```sh
pnpm add @clerc/plugin-mcp
```

## Usage

```ts
import { mcp } from "@clerc/plugin-mcp";
import { Types, cli, command } from "clerc";

const app = cli({
  name: "acme",
  version: "2.0.0",
  commands: [
    command("deploy <env>", {
      description: "Deploy application",
      args: { env: Types.Enum("staging", "prod") },
      flags: {
        dryRun: { type: Boolean, description: "Preview without deploying" },
      },
      meta: { mcp: { destructive: true } },
      run(ctx) {
        ctx.log.success(`Deployed ${ctx.args.env}`);
      },
    }),
    mcp(),
  ],
});

await app.runMain();
```

Run `acme mcp` to serve over stdio, `acme mcp --http` for Streamable HTTP, or `acme mcp --print-config` to print client configuration JSON.
