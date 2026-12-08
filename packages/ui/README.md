# @clerc/ui

Terminal UI kit with logging, callout boxes, spinners, and interactive prompts. Works with `clerc` or standalone in any Node.js CLI.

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
