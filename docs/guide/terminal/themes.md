---
title: Themes
---

# Themes

Help output, error diagnostics, `ctx.log`, boxes, spinners, and prompts share one color theme from `@clerc/theme` (re-exported by `clerc`).

## Overriding Theme Tokens

Pass `theme` on `cli()` for global styling, or pass `theme` on `app.run(argv, { theme })` for a single invocation:

```ts
import { cli, command } from "clerc";

const deploy = command("deploy", {
  run(ctx) {
    ctx.log.step(`Target: ${ctx.log.theme.accent("prod")}`);
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  theme: {
    brand: ["bold", "cyan"],
    heading: ["bold", "magenta"],
  },
  commands: [deploy],
});
```

## Theme Tokens

| Token          | Default style          | Used for                                     |
| -------------- | ---------------------- | -------------------------------------------- |
| `brand`        | `["bold", "cyan"]`     | CLI / command title, `step` label, spinners. |
| `heading`      | `["dim", "underline"]` | Help section headings (`USAGE`, `OPTIONS`).  |
| `command`      | `"bold"`               | Command names and argument tokens.           |
| `flag`         | `"bold"`               | Flag names (`-p`, `--port`).                 |
| `placeholder`  | `"cyan"`               | Value placeholders (`<number>`, `<env>`).    |
| `muted`        | `"gray"`               | Metadata tags, punctuation, secondary text.  |
| `error`        | `["bold", "red"]`      | Error labels and diagnostics.                |
| `warn`         | `"yellow"`             | Deprecation tags and warning labels.         |
| `success`      | `"green"`              | Success labels.                              |
| `info`         | `"blue"`               | Info labels.                                 |
| `accent`       | `"cyan"`               | Diagnostic tips and highlighted commands.    |
| `code`         | `"bold"`               | Inline code spans.                           |
| `bold` / `dim` | `"bold"` / `"dim"`     | General emphasis and subtle chrome.          |

Colors respect `NO_COLOR`, `FORCE_COLOR`, `CI`, and TTY detection automatically.

## Standalone Usage (`@clerc/theme` & `@clerc/terminal`)

Use `createTheme` from `@clerc/theme` together with `detectColor` and `detectUnicode` from `@clerc/terminal` when styling custom output outside `cli()`:

```ts
import { detectColor, detectUnicode } from "@clerc/terminal";
import { createTheme } from "@clerc/theme";

const theme = createTheme(detectColor(), { brand: ["bold", "cyan"] });
const arrow = detectUnicode() ? "›" : ">";

console.log(theme.brand("acme"), theme.muted(`${arrow} ready`));
```
