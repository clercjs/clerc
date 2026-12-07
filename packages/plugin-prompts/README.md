# @clerc/plugin-prompts

Clerc plugin that automatically prompts for missing required arguments and flags on interactive TTYs, with inline validation and re-prompting.

## Installation

```bash
pnpm add @clerc/plugin-prompts
```

## Usage

```ts
import { fallbackPrompts } from "@clerc/plugin-prompts";
import { Types, cli, command } from "clerc";

const app = cli({
  name: "acme",
  version: "2.0.0",
  use: [fallbackPrompts()],
  commands: [
    command("deploy <env>", {
      args: { env: Types.Enum("staging", "prod") },
      flags: {
        port: {
          type: Types.Integer({ min: 1, max: 65_535 }),
          required: true,
        },
        token: {
          type: String,
          required: true,
          meta: { prompt: { password: true } },
        },
      },
      run(ctx) {
        ctx.log.success(`Deploying to ${ctx.args.env} on ${ctx.flags.port}`);
      },
    }),
  ],
});
```
