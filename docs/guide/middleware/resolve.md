---
title: Input Resolution
---

# Input Resolution (`resolve`)

Use `middleware({ resolve(ctx) })` to supply missing arguments or flags from external sources (such as config files, keychains, or interactive prompts) after CLI and `env` parsing and before defaults, required checks, constraints, and `check()` run.

::: info Resolution precedence
Values resolve strictly in this order: `CLI > env > resolve hooks (in registration order) > default`. Returning a value for a field already present in `CLI` or `env` is ignored.
:::

## Loading Defaults from a Config File

Read the `--config` flag parsed so far, skip fields already provided on the command line or via `env`, and validate each value against the command schema with `ctx.validateFlag`:

```ts
import { readFile } from "node:fs/promises";

import { ClercError, cli, command, middleware } from "clerc";

const withConfigFile = middleware({
  flags: {
    config: { type: String, default: "acme.json" },
  },
  async resolve(ctx) {
    const file = ctx.flags.config ?? "acme.json";
    const data = JSON.parse(await readFile(file, "utf8")) as Record<
      string,
      unknown
    >;

    const flags: Record<string, unknown> = {};
    for (const desc of ctx.descriptors.flags) {
      if (ctx.provided.flags.has(desc.name) || !(desc.name in data)) {
        continue;
      }
      const check = await ctx.validateFlag(desc.name, data[desc.name]);
      if (!check.ok) {
        throw new ClercError(
          `invalid '${desc.name}' in ${file}: ${check.message}`,
        );
      }
      flags[desc.name] = check.value;
    }

    return { flags };
  },
});

const serve = command("serve", {
  flags: {
    port: { type: Number, default: 3000 },
  },
  run(ctx) {
    ctx.log.info(`Listening on ${ctx.flags.port}`);
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withConfigFile],
  commands: [serve],
});
```

Return `{ flags, args }` (either field optional), or `undefined` to leave inputs unchanged.

## `ResolveContext` Reference

| Property / Method                 | Description                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------- |
| `ctx.flags` / `ctx.args`          | Partial values already parsed from CLI and `env` (plus earlier `resolve` hooks). |
| `ctx.provided.flags` / `.args`    | `ReadonlySet<string>` of names already supplied by CLI, `env`, or earlier hooks. |
| `ctx.missing.flags` / `.args`     | Descriptors for required fields that are still missing.                          |
| `ctx.descriptors.flags` / `.args` | All flag and argument descriptors declared on the matched command.               |
| `ctx.validateFlag(name, value)`   | Validate and transform a candidate flag value against its schema.                |
| `ctx.validateArg(name, value)`    | Validate and transform a candidate positional argument value against its schema. |
| `ctx.terminal` / `ctx.log`        | Active `Terminal` and `Logger` for the run.                                      |
| `ctx.exit(code?)`                 | Stop execution early with a specific exit code (for example, `130` on cancel).   |

::: tip Interactive missing-input prompts
[`@clerc/plugin-prompts`](/packages/plugin-prompts) is built on `resolve()` to prompt interactively whenever required arguments or flags are omitted on a TTY.
:::
