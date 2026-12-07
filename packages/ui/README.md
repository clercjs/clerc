# @clerc/ui

Standalone Clerc-styled terminal UI kit — right-aligned word-label logger, boxes, spinners, and interactive prompts built on `@clack/core`.

Works with `clerc` or completely standalone in any Node.js CLI or script.

## Installation

```bash
pnpm add @clerc/ui
```

## Usage

```ts
import { createLogger } from "@clerc/ui";
import { confirm, isCancel, select } from "@clerc/ui/prompts";

const log = createLogger();

const env = await select({
  message: "Target environment",
  options: [
    { value: "staging", label: "staging" },
    { value: "prod", label: "prod" },
  ],
});

if (!isCancel(env)) {
  const ok = await confirm({ message: `Deploy to ${env}?` });
  if (!isCancel(ok) && ok) {
    await log.task(`Deploying to ${env}...`, async () => `Deployed to ${env}`);
  }
}
```
