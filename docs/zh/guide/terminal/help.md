---
title: 帮助文档
---

# 帮助文档

Clerc 根据命令、参数、选项、默认值与约束自动生成 `--help` 输出。

## 命令与选项分组

使用 `group(title, target)` 为 `commands: [...]` 中的命令或 `flags: [...]` 中的选项分组：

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

## 定制帮助区块与渲染器

设置 `help: false` 关闭 `--help` 与 `help` 子命令，或传入 `HelpOptions` 对象定制输出：

| 配置项     | 类型                                                 | 说明                                                                                                                     |
| ---------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `command`  | `boolean`                                            | 设为 `false` 保留 `-h, --help` 并禁用 `help` 子命令。                                                                    |
| `header`   | `MetaAsyncGetter<string \| void>`                    | 帮助顶部页眉（静态字符串或同步/异步 `(meta) => string`）。                                                               |
| `footer`   | `MetaAsyncGetter<string \| void>`                    | 帮助底部页脚（静态字符串或同步/异步 `(meta) => string`）。                                                               |
| `sections` | `Partial<HelpSectionRenderers>`                      | 覆写或隐藏 8 个内置区块（`header`、`usage`、`arguments`、`commands`、`options`、`globalOptions`、`examples`、`notes`）。 |
| `render`   | `(model, commandPath?) => string \| Promise<string>` | 替换整个帮助渲染器。                                                                                                     |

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

在命令处理函数中，调用 `await ctx.help.print()` 或 `await ctx.help.render()`，也可传入子命令路径（如 `await ctx.help.print(["db", "migrate"])`）。在运行外生成帮助文本可使用 `buildHelpDocument(model, node?)`、`renderHelpDocument(doc, options)` 或 `renderHelp(model, options)`。

<CliPlayground demo="help/customHelp" />

::: tip 定制配色
需要修改 `--help`、错误诊断与 `ctx.log` 的配色时，见 [主题](/zh/guide/terminal/themes)。
:::
