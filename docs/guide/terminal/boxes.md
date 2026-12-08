---
title: Boxes
---

# Boxes (`log.box.*`)

`ctx.log.box` renders framed callout panels for all six log levels (`step`, `info`, `success`, `warn`, `error`, `debug`), also available standalone from `@clerc/ui`.

## Usage

Pass a title and one or more detail lines to place the title in the top border, or pass a single message for a body-only box. Long lines wrap to the terminal width:

```ts
import type { CommandContext } from "clerc";

declare const ctx: CommandContext;
// ---cut---
ctx.log.box.warn(
  "Dry run mode",
  "No remote changes were written.",
  `Pass ${ctx.log.theme.accent("--confirm")} to execute.`,
);
```

<CliPlayground demo="widgets/calloutBox" />
