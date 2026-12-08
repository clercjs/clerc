---
title: 选项
---

# 选项

在 `flags` 中用驼峰命名定义选项，命令行同时接受 `--kebab-case` 与 `--camelCase`。

## 简写与完整配置

只需要指定类型时直接传构造函数或 Schema；需要短选项、必填、默认值、环境变量或数组约束时传入配置对象：

```ts
import { Types, command } from "clerc";

const serve = command("serve", {
  flags: {
    open: Boolean, // shorthand: boolean (defaults to false)
    host: String, // shorthand: string | undefined
    token: {
      type: String,
      required: true, // inferred as string
      env: "ACME_TOKEN",
      placeholder: "<secret>",
      description: "API authentication token",
    },
    port: {
      type: Types.Integer({ min: 1, max: 65_535 }),
      short: "p",
      aliases: ["listen"],
      default: 3000,
      env: "PORT",
      description: "Port to listen on",
    },
  },
  run(ctx) {
    ctx.flags;
    //  ^?
  },
});
```

## 支持的命令行写法

- **长选项**：`--port 8080` 或 `--port=8080`
- **短选项**：`-p 8080`、`-p=8080` 或紧贴写法 `-p8080`
- **短选项合并**：`-vrn` 等价于 `-v -r -n`；`-vo dist` 开启 `-v` 并将 `dist` 传给 `-o`
- **布尔取反**：`Boolean` 默认支持 `--no-<flag>`（`default: true` 时 `--help` 显示 `--cache, --no-cache`；设 `negatable: false` 关闭）
- **显式布尔值**：`--cache=false`、`--cache=0`、`--cache=true`、`--cache=1`

## 数组选项、分隔符与计数器

设置 `multiple: true` 将多次传入的值收集为数组（可配合 `delimiter`、`unique`、`minItems`、`maxItems`），或用 `Types.Counter` 统计重复出现次数：

```ts
import { Types, command } from "clerc";

const build = command("build", {
  flags: {
    // Repeatable array with comma delimiter and bounds: -t a,b -t c -> ["a", "b", "c"]
    tags: {
      type: String,
      multiple: true,
      unique: true,
      minItems: 1,
      maxItems: 5,
      short: "t",
      delimiter: ",",
      description: "Release tags",
    },
    // Counter: -vvv -> 3 (defaults to 0)
    verbose: {
      type: Types.Counter,
      short: "v",
      description: "Increase verbosity",
    },
  },
  run(ctx) {
    ctx.flags.tags;
    //        ^?
    ctx.flags.verbose;
    //        ^?
  },
});
```

<CliPlayground demo="flags/arraysAndCounters" />

## 可选值选项（`implicitValue`）

类似 `node --inspect` 或 `git log --color` 的选项：未传时取 `default`（或 `undefined`），仅传 `--inspect` 时取 `implicitValue`，显式传 `--inspect=9230` 时取解析后的值：

```ts
import { command } from "clerc";

// ---cut---
const dev = command("dev", {
  flags: {
    inspect: {
      type: Number,
      short: "I",
      implicitValue: 9229,
      description: "Enable inspector",
    },
  },
  run(ctx) {
    // $ acme dev                -> undefined
    // $ acme dev --inspect      -> 9229
    // $ acme dev --inspect=9230 -> 9230
    ctx.flags.inspect;
    //        ^?
  },
});
```

::: info 显式传值请使用 `=`
为带有 `implicitValue` 的选项显式指定值时使用 `--inspect=9230` 或 `-I9230`，避免把紧随其后的位置参数（如 `acme dev -I src/index.ts`）当作选项值。
:::

<CliPlayground demo="flags/implicitValue" />

## 惰性默认值、环境变量解析与可见性

- **惰性默认值函数**：`default: () => ...` 在每次运行时重新求值。在函数上设置 `.display` 可自定义 `--help` 中 `[default: ...]` 的展示文本：
  ```ts
  import type { DefaultValueFunction } from "clerc";
  import { command } from "clerc";

  const defaultCwd: DefaultValueFunction<string> = () => process.cwd();
  defaultCwd.display = "current directory";

  const scan = command("scan", {
    flags: {
      dir: { type: String, default: defaultCwd },
    },
    run() {},
  });
  ```
- **环境变量解析规则（`env`）**：
  - `Boolean` 选项解析 `true` / `1` / `false` / `0`（不区分大小写）。
  - `Types.Counter` 解析非负整数（`2` → `2`）或布尔字面量（`true` → `1`、`false` → `0`）。
  - `multiple: true` 数组选项按 `delimiter ?? ","` 切分并对每项 `trim()`。
  - 必填选项可以通过环境变量满足；命令行和环境变量都未提供时，报错会提示对应的环境变量名。
- **隐藏与弃用**：`hidden: true` 将选项从 `--help`、补全和 MCP Schema 中隐藏（命令行传入时仍可解析）；`deprecated: true | "use --new-flag"` 在 `--help` 中标注弃用并在使用时向 `stderr` 输出警告。

## `FlagOptions` 配置项

| 配置项          | 类型                           | 说明                                                                    |
| --------------- | ------------------------------ | ----------------------------------------------------------------------- |
| `type`          | `SingleType`                   | 必填。原生构造函数、`Types.*`、自定义解析函数或 Standard Schema v1。    |
| `short`         | `string`                       | 单字符短选项（如 `"p"` 对应 `-p`）。                                    |
| `aliases`       | `string \| string[]`           | 额外长选项别名（如 `["out", "outFile"]`）。                             |
| `description`   | `string`                       | 展示在 `--help`、补全候选与 MCP 工具 Schema 中的说明。                  |
| `placeholder`   | `string`                       | 自定义 `--help` 中的值占位符（默认为 `<类型>`）。                       |
| `default`       | `T \| DefaultValueFunction<T>` | 默认值或惰性工厂函数（与 `required: true` 互斥）。                      |
| `implicitValue` | `T \| DefaultValueFunction<T>` | 仅传选项名时的隐式取值（仅限单值选项）。                                |
| `required`      | `boolean`                      | 要求必须通过命令行或环境变量提供（否则抛 `MissingRequiredFlagError`）。 |
| `env`           | `string`                       | 环境变量回退名。                                                        |
| `multiple`      | `boolean`                      | 允许多次传入并收集为数组。                                              |
| `delimiter`     | `string`                       | 数组选项的值分隔符（需配合 `multiple: true`）。                         |
| `unique`        | `boolean`                      | 数组选项元素去重校验。                                                  |
| `minItems`      | `number`                       | 数组选项最少元素个数。                                                  |
| `maxItems`      | `number`                       | 数组选项最多元素个数。                                                  |
| `negatable`     | `boolean`                      | 是否为 `Boolean` 选项启用 `--no-<flag>`（默认 `true`）。                |
| `group`         | `string`                       | 指定所属 `--help` 分组名（等价于 `group(title, ...)`）。                |
| `hidden`        | `boolean`                      | 从 `--help`、补全与 MCP 中隐藏。                                        |
| `deprecated`    | `boolean \| string`            | 标记为已弃用并在使用时向 `stderr` 告警。                                |
| `complete`      | `CompletionOption`             | 静态候选、`Complete.*`、`false` 或动态 `complete(ctx)` 函数。           |
| `meta`          | `FlagMeta`                     | 开放元数据对象（可通过 `FlagCustomMeta` 扩展类型）。                    |

## 约束与共享选项

- **分组与约束**：`flags` 接受普通对象、`group(title, flags)`、约束组合子（`oneOf`、`exclusive`、`together`、`atLeastOne`）或它们的数组组合，见 [约束](/zh/guide/constraints)。
- **跨命令共享**：将共享选项定义在 `middleware({ flags: { ... } })` 中，通过命令上的 `use: [mw]` 获得 `ctx.flags` 类型推导，并用 `use(mw, commands)` 或 `cli({ use: [mw] })` 控制作用范围。子命令声明同名局部选项时，优先使用局部定义，见 [作用域](/zh/guide/middleware/scoping)。
