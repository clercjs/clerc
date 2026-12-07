---
title: "@clerc/docgen"
---

# @clerc/docgen

Generate Unix `man(7)` pages (compatible with `groff` and `mandoc`) and GitHub-Flavored Markdown reference documentation from your Clerc CLI.

## Installation

::: code-group

```sh [pnpm]
pnpm add -D @clerc/docgen
```

```sh [npm]
npm install -D @clerc/docgen
```

:::

## Usage

Pass your CLI instance to `@clerc/docgen` in a build or release script:

```ts
import {
  generateManPages,
  generateMarkdownDocs,
  renderManPage,
  renderSingleMarkdown,
} from "@clerc/docgen";
import { Types, cli, command } from "clerc";

const app = cli({
  name: "acme",
  version: "2.0.0",
  description: "Acme deployment toolkit",
  commands: [
    command("deploy <env>", {
      description: "Deploy service to target environment",
      args: { env: Types.Enum("staging", "prod") },
      flags: {
        port: { type: Types.Integer(), short: "p", default: 3000, env: "PORT" },
      },
      run() {},
    }),
  ],
});

// Write man(7) files: dist/man/acme.1, dist/man/acme-deploy.1
await generateManPages(app, "./dist/man", {
  authors: ["Acme Team"],
  homepage: "https://acme.example.com",
});

// Write linked Markdown pages: docs/cli/index.md, docs/cli/deploy.md
await generateMarkdownDocs(app, "./docs/cli", { frontmatter: true });

// Or render strings in memory
const deployMan = await renderManPage(app, ["deploy"]);
const fullReadme = await renderSingleMarkdown(app, { headingLevel: 2 });
```

## API Reference

| Export                                           | Returns                       | Description                                                                  |
| ------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------- |
| `renderManPage(source, commandPath?, options?)`  | `Promise<string>`             | Render a single command's `man(7)` roff page.                                |
| `buildManPages(source, options?)`                | `Promise<GeneratedDocFile[]>` | Build all man pages in memory (`<name>.1`, `<name>-<subcommand>.1`, ...).    |
| `generateManPages(source, outDir, options?)`     | `Promise<string[]>`           | Write all man pages to `outDir` and return the written file paths.           |
| `renderMarkdown(source, commandPath?, options?)` | `Promise<string>`             | Render a single command's Markdown reference page.                           |
| `renderSingleMarkdown(source, options?)`         | `Promise<string>`             | Render the entire command tree into one Markdown document with anchor links. |
| `buildMarkdownDocs(source, options?)`            | `Promise<GeneratedDocFile[]>` | Build linked Markdown pages in memory (`index.md`, `<subcommand>.md`, ...).  |
| `generateMarkdownDocs(source, outDir, options?)` | `Promise<string[]>`           | Write all Markdown pages to `outDir` and return the written file paths.      |

## Options

### Shared (`DocgenOptions`)

| Option            | Type                                          | Default | Description                                                          |
| ----------------- | --------------------------------------------- | ------- | -------------------------------------------------------------------- |
| `includeBuiltins` | `boolean`                                     | `false` | Include built-in commands such as `help`.                            |
| `filter`          | `(commandPath: readonly string[]) => boolean` | —       | Select which command paths produce pages (`[]` is the root command). |

### Man Pages (`ManOptions`)

| Option     | Type                | Default              | Description                                          |
| ---------- | ------------------- | -------------------- | ---------------------------------------------------- |
| `section`  | `number`            | `1`                  | Unix manual section number (`.1` for user commands). |
| `date`     | `string`            | Today (`YYYY-MM-DD`) | Date shown in the footer.                            |
| `source`   | `string`            | `<name> <version>`   | Source label shown in the left footer.               |
| `manual`   | `string`            | `"User Commands"`    | Center manual header title.                          |
| `authors`  | `readonly string[]` | —                    | Optional `AUTHORS` section entries.                  |
| `homepage` | `string`            | —                    | Optional homepage URL appended to `SEE ALSO`.        |

Man pages automatically derive `NAME`, `SYNOPSIS`, `DESCRIPTION`, `ARGUMENTS`, `COMMANDS` / `SUBCOMMANDS`, `OPTIONS`, `GLOBAL OPTIONS`, `ENVIRONMENT` (from all bound `env` variables), `EXAMPLES`, `NOTES`, and `SEE ALSO` cross-references.

### Markdown (`MarkdownOptions`)

| Option          | Type                                                          | Default | Description                                                                   |
| --------------- | ------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `frontmatter`   | `boolean \| ((doc: HelpDocument) => Record<string, unknown>)` | `false` | Prepend YAML frontmatter (`true` emits `title` and `description`).            |
| `headingLevel`  | `number`                                                      | `1`     | Top-level heading level (`1` = `#`, `2` = `##`, etc.).                        |
| `fileExtension` | `string`                                                      | `".md"` | Extension used for filenames and multi-page links (e.g. `""` for clean URLs). |
