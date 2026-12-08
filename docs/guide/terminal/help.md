---
title: Help
---

# Help

Clerc generates `--help` output from your commands, arguments, flags, defaults, and constraints.

## Grouping Commands and Options

Use `group(title, target)` to group commands inside `commands: [...]` or flags inside `flags: [...]`:

```ts
import { cli, command, group } from "clerc";

const build = command("build <entry>", {
  aliases: ["b"],
  description: "Compile source files",
  args: { entry: { description: "Entry file path" } },
  flags: [
    { output: { type: String, short: "o", description: "Output directory" } },
    group("Input Options", {
      src: { type: String, description: "Source directory" },
      cache: {
        type: Boolean,
        default: true,
        description: "Use build cache",
      },
    }),
  ],
  run() {},
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  description: "Build and deploy TypeScript apps",
  examples: [["$ acme build src/index.ts -o dist", "Build with custom outDir"]],
  notes: ["Set NO_COLOR=1 to disable ANSI colors."],
  commands: [group("Core", [build])],
});
```

<CliPlayground demo="help/groupedHelp" />

## Customizing Sections and Renderers

Set `help: false` to disable `--help` and the `help` subcommand, or pass a `HelpOptions` object:

| Option     | Type                                                 | Description                                                                                                                                   |
| ---------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `command`  | `boolean`                                            | Set `false` to keep `-h, --help` and disable the `help` subcommand.                                                                           |
| `header`   | `MetaAsyncGetter<string \| void>`                    | Static string or sync/async `(meta) => string` prepended above help output.                                                                   |
| `footer`   | `MetaAsyncGetter<string \| void>`                    | Static string or sync/async `(meta) => string` appended below help output.                                                                    |
| `sections` | `Partial<HelpSectionRenderers>`                      | Override or hide any of the 8 default sections (`header`, `usage`, `arguments`, `commands`, `options`, `globalOptions`, `examples`, `notes`). |
| `render`   | `(model, commandPath?) => string \| Promise<string>` | Replace the entire help renderer.                                                                                                             |

```ts
import { cli, defaultHelpSections } from "clerc";

const app = cli({
  name: "acme",
  version: "2.0.0",
  help: {
    command: true,
    footer: (meta) => `Docs: https://example.com/${meta.name}`,
    sections: {
      header: (doc, ctx) => defaultHelpSections.header(doc, ctx),
      notes: () => undefined, // hide NOTES section
    },
  },
});
```

Inside a command handler, call `await ctx.help.print()` or `await ctx.help.render()`, optionally passing a command path such as `await ctx.help.print(["db", "migrate"])`. Outside a run, use `buildHelpDocument(model, node?)`, `renderHelpDocument(doc, options)`, or `renderHelp(model, options)`.

<CliPlayground demo="help/customHelp" />

::: tip Customizing colors
To override colors used in `--help`, diagnostics, and `ctx.log`, see [Themes](/guide/terminal/themes).
:::
