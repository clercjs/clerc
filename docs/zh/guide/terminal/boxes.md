---
title: 边框面板
---

# 边框面板（`log.box.*`）

`ctx.log.box` 为六个日志级别（`step`、`info`、`success`、`warn`、`error`、`debug`）提供带边框的提示面板，也可通过 `@clerc/ui` 独立使用。

## 用法

传入标题和一条或多条详情行时，标题显示在上边框；只传一条消息时仅显示正文。长行会按终端宽度自动折行：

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
