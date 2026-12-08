---
title: Commands
---

# Commands

Define commands with `command(spec, options)` and pass them to `cli({ commands: [...] })`.

## Defining a Command

```ts
import { cli, command } from "clerc";

const clone = command("clone <repo> [dir]", {
  aliases: ["c"],
  description: "Clone a repository into a directory",
  flags: {
    depth: { type: Number, description: "Create a shallow clone" },
  },
  run(ctx) {
    ctx.args.repo;
    //       ^?
    ctx.args.dir;
    //       ^?
    ctx.log.info(`Cloning ${ctx.args.repo} into ${ctx.args.dir ?? "."}`);
  },
});

const app = cli({
  name: "git-lite",
  version: "1.0.0",
  commands: [clone],
});
```

## Single-Command CLIs

For tools with no subcommands (like `curl` or `bumpp`), pass `run` directly to `cli(options)` or `cli(spec, options)`:

::: code-group

```ts [Flags only]
import { cli } from "clerc";

const app = cli({
  name: "serve",
  version: "1.0.0",
  description: "Start a static file server",
  flags: {
    port: { type: Number, short: "p", default: 3000 },
  },
  run(ctx) {
    ctx.log.info(`Listening on http://localhost:${ctx.flags.port}`);
  },
});
```

```ts [With positional args]
import { cli } from "clerc";

const app = cli("[files...]", {
  name: "bumpp",
  version: "1.0.0",
  description: "Bump package versions",
  flags: {
    yes: { type: Boolean, short: "y" },
  },
  run(ctx) {
    ctx.args.files;
    //       ^?
  },
});
```

:::

## Hidden Commands, Dynamic Help, and Lazy Loading

- **Hidden commands (`hidden: true`)**: Excluded from `--help`, typo suggestions, shell completions, and MCP tools (unless `meta.mcp.enabled: true` is set), while still directly invocable.
- **Dynamic `examples` and `notes`**: Accept a static array or a sync/async getter `(meta) => [...]` receiving `CliMeta` (`name`, `version`, `description`).
- **Lazy loading**: Dynamically `import()` heavy modules inside `async run(ctx)` so they load only when that command runs:

```ts
import { command } from "clerc";

// ---cut---
const analyze = command("analyze <entry>", {
  description: "Analyze bundle size",
  examples: (meta) => [
    [`$ ${meta.name} analyze src/index.ts`, "Inspect entry"],
  ],
  async run(ctx) {
    const { runBundleAnalysis } = await import("./commands/analyze.js");
    await runBundleAnalysis(ctx);
  },
});
```

## Deprecating Commands

Set `deprecated: true` or a migration message. Clerc tags the command in `--help` and logs a warning to `stderr` when invoked (suppressed when `ctx.log.level` is `"error"` or `"silent"`):

```ts
import { command } from "clerc";

// ---cut---
const initLegacy = command("init-legacy", {
  deprecated: "use 'acme create' instead",
  run() {},
});
```

<CliPlayground demo="commands/deprecated" />

::: tip Next steps

- Nesting commands, namespaces, and default subcommands: [Subcommands](/guide/commands/subcommands)
- Forwarding flags to child processes: [Passthrough](/guide/commands/passthrough)
- Grouping commands or scoping middleware to a subtree: [Scoping](/guide/middleware/scoping)
  :::
