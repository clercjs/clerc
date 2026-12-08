---
title: "@clerc/docgen"
---

# @clerc/docgen

从你的 Clerc CLI 定义生成 Unix `man(7)` 手册页和 Markdown 参考文档。

## 安装

::: code-group

```sh [pnpm]
pnpm add -D @clerc/docgen
```

```sh [npm]
npm install -D @clerc/docgen
```

:::

## 用法

在构建或发版脚本中传入你的 CLI：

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

## API 一览

| 导出函数                                         | 返回值                        | 说明                                                             |
| ------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------- |
| `renderManPage(source, commandPath?, options?)`  | `Promise<string>`             | 渲染单个命令的 `man(7)` 手册页。                                 |
| `buildManPages(source, options?)`                | `Promise<GeneratedDocFile[]>` | 在内存中构建全部手册页（`<name>.1`、`<name>-<subcommand>.1`）。  |
| `generateManPages(source, outDir, options?)`     | `Promise<string[]>`           | 将全部手册页写入 `outDir` 并返回文件路径列表。                   |
| `renderMarkdown(source, commandPath?, options?)` | `Promise<string>`             | 渲染单个命令的 Markdown 参考页。                                 |
| `renderSingleMarkdown(source, options?)`         | `Promise<string>`             | 将整棵命令树合并为单份带锚点跳转的 Markdown 文档。               |
| `buildMarkdownDocs(source, options?)`            | `Promise<GeneratedDocFile[]>` | 在内存中构建多页互链 Markdown（`index.md`、`<subcommand>.md`）。 |
| `generateMarkdownDocs(source, outDir, options?)` | `Promise<string[]>`           | 将全部 Markdown 页面写入 `outDir` 并返回文件路径列表。           |

## 配置项

### 通用配置（`DocgenOptions`）

| 配置项            | 类型                                          | 默认值  | 说明                                            |
| ----------------- | --------------------------------------------- | ------- | ----------------------------------------------- |
| `includeBuiltins` | `boolean`                                     | `false` | 是否包含内置命令（如 `help`）。                 |
| `filter`          | `(commandPath: readonly string[]) => boolean` | —       | 按命令路径过滤需要生成的页面（根命令为 `[]`）。 |

### Man Page（`ManOptions`）

| 配置项     | 类型                | 默认值               | 说明                                    |
| ---------- | ------------------- | -------------------- | --------------------------------------- |
| `section`  | `number`            | `1`                  | Unix 手册章节号（用户命令默认为 `1`）。 |
| `date`     | `string`            | 当天（`YYYY-MM-DD`） | 页脚显示的日期。                        |
| `source`   | `string`            | `<name> <version>`   | 左下角显示的来源与版本标识。            |
| `manual`   | `string`            | `"User Commands"`    | 顶部居中显示的手册标题。                |
| `authors`  | `readonly string[]` | —                    | 可选的 `AUTHORS` 章节内容。             |
| `homepage` | `string`            | —                    | 可选的项目主页链接，追加到 `SEE ALSO`。 |

生成的 man page 会自动汇总 `NAME`、`SYNOPSIS`、`DESCRIPTION`、`ARGUMENTS`、`COMMANDS` / `SUBCOMMANDS`、`OPTIONS`、`GLOBAL OPTIONS`、`ENVIRONMENT`（汇总所有绑定的环境变量）、`EXAMPLES`、`NOTES` 以及父子命令的 `SEE ALSO` 交叉引用。

### Markdown（`MarkdownOptions`）

| 配置项          | 类型                                                          | 默认值  | 说明                                                                       |
| --------------- | ------------------------------------------------------------- | ------- | -------------------------------------------------------------------------- |
| `frontmatter`   | `boolean \| ((doc: HelpDocument) => Record<string, unknown>)` | `false` | 是否生成 YAML frontmatter（传 `true` 默认写入 `title` 和 `description`）。 |
| `headingLevel`  | `number`                                                      | `1`     | 顶层标题层级（`1` 为 `#`，`2` 为 `##`，依此类推）。                        |
| `fileExtension` | `string`                                                      | `".md"` | 文件名与多页链接后缀（如传 `""` 适配无后缀路由）。                         |
