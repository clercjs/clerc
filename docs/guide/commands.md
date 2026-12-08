---
title: Commands
---

# Commands

Define commands with `command(spec, options)` and pass them to `cli({ commands: [...] })`.

## Defining Commands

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

## Subcommands and Namespaces

Nest child commands under `commands: [...]` on a parent `command()`. A parent with neither `run` nor `default` acts as a **namespace**: running `acme db` prints subcommand help for `db`, and mistyping `acme db migrat` suggests `db migrate`.

```ts
import { cli, command } from "clerc";

const dbMigrate = command("migrate", {
  aliases: ["m", "db-migrate"],
  description: "Run pending migrations",
  run(ctx) {
    ctx.calledAs; // "db migrate" or "db m"
    ctx.commandPath; // ["db", "migrate"]
  },
});

const dbSeed = command("seed", {
  description: "Seed sample data",
  run(ctx) {
    ctx.log.success("Seeded database");
  },
});

const db = command("db", {
  description: "Database management commands",
  commands: [dbMigrate, dbSeed],
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  commands: [db],
});
```

Single-word aliases resolve under the parent namespace (`acme db m`). Multi-word aliases register from the root (such as `aliases: ["db m"]`). Global and parent flags work **before or after** subcommand names: `acme --env prod db migrate` and `acme db migrate --env prod` are equivalent.

<CliPlayground demo="commands/subcommands" />

## Scoping and Grouping (`use` and `group`)

Use `use(middlewares, commands)` to apply shared flags, `setup` state, hooks, and `onError` handlers to a specific subset of commands. Combine with `group(title, commands)` to organize `--help` output:

```ts
import { cli, command, group, middleware, use } from "clerc";

const withAuth = middleware({
  flags: { token: { type: String, required: true, env: "ACME_TOKEN" } },
  setup: (ctx) => ({ token: ctx.flags.token }),
});

const deploy = command("deploy", {
  use: [withAuth],
  run(ctx) {
    ctx.log.info(`Deploying with ${ctx.state.token}`);
  },
});

const serve = command("serve", {
  run(ctx) {
    ctx.log.info("Starting local server");
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  commands: [group("Admin", use(withAuth, [deploy])), group("Local", [serve])],
});
```

`commands` flattens nested arrays automatically, so `group(...)` and `use(...)` can be nested directly.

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

## Default Subcommand (`default`)

Tools like `vite` expose subcommands (`vite build`, `vite preview`) while bare `vite` or `vite ./my-app` runs `vite dev`. Pass the target command to `default` on `cli()` or a namespace `command()`:

```ts
import { cli, command } from "clerc";

const dev = command("dev [root]", {
  description: "Start dev server",
  flags: { port: { type: Number, short: "p", default: 5173 } },
  run(ctx) {
    ctx.log.info(`Serving ${ctx.args.root ?? "."} on ${ctx.flags.port}`);
  },
});

const build = command("build [root]", {
  description: "Build for production",
  run() {},
});

const app = cli({
  name: "vite",
  version: "1.0.0",
  commands: [dev, build],
  default: dev,
});
```

Routing rules for `default`:

- `vite` or `vite -p 3000` runs `dev`.
- `vite --help` prints root help with `[default]` next to `dev`; `vite --version` prints the version.
- When `dev` accepts positional arguments (`dev [root]`), `vite ./app` forwards `./app` to `dev`.
- When `dev` takes no positional arguments, `vite biuld` throws `UnknownCommandError` and suggests `'build'`.
- If a parent command has its own distinct signature alongside subcommands (such as `pr [id]` with `pr ls`), define `run` directly on the parent `command("pr [id]", { commands: [prLs], run })`.

<CliPlayground demo="commands/defaultCommand" />

## Forwarding Arguments (`stopParsing`)

For wrapper commands that pass trailing flags to a child process, set `stopParsing`. Once triggered, the matching token and all remaining tokens are bound as raw positionals in `ctx.args`:

- `"first-positional"`: stop parsing flags at the first positional argument (for `npx`-style `exec <cmd> [args...]`).
- `"unknown-flag"`: stop parsing flags at the first unrecognized flag and forward it as a positional.
- `(token) => boolean`: receives `{ kind, raw, index, positionalCount }` and stops parsing when it returns `true`.

```ts
import { command } from "clerc";

// ---cut---
const execCmd = command("exec <cmd> [args...]", {
  stopParsing: "first-positional",
  flags: {
    quiet: { type: Boolean, short: "q" },
  },
  run(ctx) {
    // $ acme exec -q git --status -s
    // ctx.flags.quiet -> true
    // ctx.args.cmd    -> "git"
    // ctx.args.args   -> ["--status", "-s"]
  },
});

const runCmd = command("run <env> <script> [args...]", {
  stopParsing: (token) =>
    token.kind === "positional" && token.positionalCount === 1,
  flags: { verbose: Boolean },
  run(ctx) {
    // $ acme run prod --verbose app.ts --port 3000
    // ctx.flags.verbose -> true
    // ctx.args.env      -> "prod"
    // ctx.args.script   -> "app.ts"
    // ctx.args.args     -> ["--port", "3000"]
  },
});
```

<CliPlayground demo="commands/stopParsing" />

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
