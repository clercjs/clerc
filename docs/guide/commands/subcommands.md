---
title: Subcommands
---

# Subcommands

Nest commands under `commands: [...]` to build multi-level command trees and namespaces, or set `default` to dispatch a bare invocation to a default subcommand.

## Namespaces and Nested Commands

A parent `command()` with neither `run` nor `default` acts as a **namespace**: running `acme db` prints subcommand help for `db`, and mistyping `acme db migrat` suggests `db migrate`:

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

- Single-word aliases resolve under the parent namespace (`acme db m`).
- Multi-word aliases register from the root (such as `aliases: ["db m"]`).
- Global and parent flags work before or after subcommand names: `acme -v db migrate` and `acme db migrate -v` are equivalent.

<CliPlayground demo="commands/subcommands" />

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

Routing rules:

- `vite` or `vite -p 3000` runs `dev`.
- `vite --help` prints root help with `[default]` next to `dev`; `vite --version` prints the version.
- When `dev` accepts positional arguments (`dev [root]`), `vite ./app` forwards `./app` to `dev`.
- When `dev` takes no positional arguments, `vite biuld` throws `UnknownCommandError` and suggests `'build'`.
- If a parent command has its own distinct signature alongside subcommands (such as `pr [id]` with `pr ls`), define `run` directly on the parent `command("pr [id]", { commands: [prLs], run })`.

<CliPlayground demo="commands/defaultCommand" />
