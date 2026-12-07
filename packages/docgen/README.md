# @clerc/docgen

Generate Unix `man(7)` pages and Markdown reference documentation from your Clerc CLI.

## Installation

```sh
pnpm add -D @clerc/docgen
```

## Usage

```ts
import {
  generateManPages,
  generateMarkdownDocs,
  renderManPage,
  renderSingleMarkdown,
} from "@clerc/docgen";

import { app } from "./cli";

// Write man(7) pages (acme.1, acme-deploy.1, ...)
await generateManPages(app, "./dist/man");

// Write linked Markdown reference pages (index.md, deploy.md, ...)
await generateMarkdownDocs(app, "./docs/cli", { frontmatter: true });

// Or render strings in memory
const man = await renderManPage(app, ["deploy"]);
const markdown = await renderSingleMarkdown(app);
```
