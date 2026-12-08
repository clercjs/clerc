---
title: "@clerc/plugin-update-notifier"
---

# @clerc/plugin-update-notifier

在命令运行期间检查 npm 新版本的中间件。结果缓存在 `$XDG_CACHE_HOME/clerc-update-notifier`，命令结束后输出升级提示。

## 安装

::: code-group

```sh [pnpm]
pnpm add @clerc/plugin-update-notifier
```

```sh [npm]
npm install @clerc/plugin-update-notifier
```

:::

## 用法

将 `updateNotifier()` 放在 `use: [...]` 首位，使其在命令开始时发起检查，并在内层中间件结束后输出提示：

```ts
import { updateNotifier } from "@clerc/plugin-update-notifier";
import { cli } from "clerc";

const app = cli({
  name: "acme-cli",
  version: "2.0.0",
  use: [
    updateNotifier({
      // All options are optional; defaults to ctx.model.meta.name and ctx.model.meta.version
      checkIntervalMs: 1000 * 60 * 60 * 24, // 24h
      postRunGraceMs: 250,
    }),
  ],
  commands: [
    // ...
  ],
});
```

<TerminalWindow title="命令结束后的 stderr 提示框" :lines='[" {yellow:warn} {faint:╭─} {bold:Update available:} {muted:2.0.0} → {green:2.1.0} {faint:───╮}","      {faint:│}  {muted:Run} {cyan:npm i -g acme-cli} {muted:to update}    {faint:│}","      {faint:╰─────────────────────────────────────╯}"]' />

## `UpdateNotifierOptions` 配置项

| 配置项            | 类型                      | 默认值                         | 说明                                           |
| ----------------- | ------------------------- | ------------------------------ | ---------------------------------------------- |
| `packageName`     | `string`                  | `ctx.model.meta.name`          | 要查询的 npm 包名。                            |
| `version`         | `string`                  | `ctx.model.meta.version`       | 当前版本，用于和远端最新版本比对。             |
| `distTag`         | `string`                  | `"latest"`                     | 查询的 npm dist-tag（如 `"next"`、`"beta"`）。 |
| `checkIntervalMs` | `number`                  | `86_400_000`（24 小时）        | 两次网络检查之间的最小间隔毫秒数。             |
| `registryUrl`     | `string`                  | `"https://registry.npmjs.org"` | 自定义 npm registry 根地址。                   |
| `installCommand`  | `string`                  | `` `npm i -g ${name}` ``       | 更新提示框中展示的升级命令。                   |
| `timeoutMs`       | `number`                  | `1500`                         | registry 请求超时毫秒数。                      |
| `postRunGraceMs`  | `number`                  | `250`                          | 命令结束后最多等待的毫秒数，超时则跳过提示。   |
| `cacheDir`        | `string`                  | `$XDG_CACHE_HOME` / `~/.cache` | 覆盖检查时间戳的缓存目录。                     |
| `fetch`           | `typeof globalThis.fetch` | `globalThis.fetch`             | 自定义 `fetch` 实现（方便测试或走代理）。      |

## 默认行为

- 设置了 `CI`、`NO_UPDATE_NOTIFIER` 或非交互终端（`!ctx.terminal.isTTY`）时跳过。
- `ctx.log.level` 为 `"error"` 或 `"silent"`（例如搭配 `verbosity()` 传入 `-q`）时静默。
- 进入命令时发起检查，命令与内层中间件结束后输出提示。
- 命令结束后最多等待 `postRunGraceMs`（默认 `250ms`），超时则跳过提示。
