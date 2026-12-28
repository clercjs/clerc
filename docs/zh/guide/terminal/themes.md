---
title: 主题
---

# 主题

帮助输出、错误诊断、`ctx.log`、边框面板、Spinner 与交互提问共用同一套来自 `@clerc/theme` 的配色主题（已由 `clerc` 重导出）。

## 覆写主题 Token

通过 `cli({ theme })` 全局覆写配色，或在单次调用 `app.run(argv, { theme })` 中临时覆写：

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

## 主题 Token 一览

| Token          | 默认样式               | 用途                                        |
| -------------- | ---------------------- | ------------------------------------------- |
| `brand`        | `["bold", "cyan"]`     | CLI / 命令标题、`step` 日志标签与 Spinner。 |
| `heading`      | `["dim", "underline"]` | 帮助区块标题（`USAGE`、`OPTIONS` 等）。     |
| `command`      | `"bold"`               | 命令名与位置参数 token。                    |
| `flag`         | `"bold"`               | 选项名（`-p`、`--port`）。                  |
| `placeholder`  | `"cyan"`               | 值占位符（`<number>`、`<env>`）。           |
| `muted`        | `"gray"`               | 元数据标签、分隔符与次要文本。              |
| `error`        | `["bold", "red"]`      | 错误标签与诊断标题。                        |
| `warn`         | `"yellow"`             | 弃用标签与警告提示。                        |
| `success`      | `"green"`              | 成功标签。                                  |
| `info`         | `"blue"`               | 信息标签。                                  |
| `accent`       | `"cyan"`               | 诊断 `tip` 提示与高亮命令。                 |
| `code`         | `"bold"`               | 行内代码片段。                              |
| `bold` / `dim` | `"bold"` / `"dim"`     | 常规加粗与弱化修饰。                        |

颜色输出自动遵循 `NO_COLOR`、`FORCE_COLOR`、`CI` 与 TTY 检测。

## 独立使用（`@clerc/theme` 与 `@clerc/terminal`）

在 `cli()` 之外自定义终端样式时，可将 `@clerc/theme` 的 `createTheme` 与 `@clerc/terminal` 的 `detectColor`、`detectUnicode` 配合使用：

```ts
import { detectColor, detectUnicode } from "@clerc/terminal";
import { createTheme } from "@clerc/theme";

const theme = createTheme(detectColor(), { brand: ["bold", "cyan"] });
const arrow = detectUnicode() ? "›" : ">";

console.log(theme.brand("acme"), theme.muted(`${arrow} ready`));
```
