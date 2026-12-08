---
title: 类型
---

# 类型

选项和位置参数共用同一套类型系统。可以传入原生构造函数（`String`、`Number`、`Boolean`）、内置 `Types.*`、自定义解析函数，或任意 [Standard Schema v1](https://standardschema.dev) 校验器（Zod、Valibot、ArkType）。

一份 Schema 同时用于五个地方：

1. **运行期校验与类型转换**（支持同步与异步）
2. **`ctx.args` 与 `ctx.flags` 的 TypeScript 类型推导**
3. **`--help` 中的占位标签**（如 `<staging|prod>`、`<1..65535>`）
4. **Shell 自动补全候选值**（枚举值在 `@clerc/plugin-completions` 中自动补全）
5. **MCP 工具的 `inputSchema`**（在 `@clerc/plugin-mcp` 中通过 Standard JSON Schema v1 导出）

## 内置 `Types`

| 构造器                           | 可选参数                                                           | 推导类型       |
| -------------------------------- | ------------------------------------------------------------------ | -------------- |
| `Types.Enum(...values)`          | 一个或多个字符串字面量                                             | 字面量联合类型 |
| `Types.Integer(options?)`        | `{ min?, max?, display? }`                                         | `number`       |
| `Types.Number(options?)`         | `{ min?, max?, display? }`                                         | `number`       |
| `Types.String(options?)`         | `{ trim?, nonEmpty?, minLength?, maxLength?, pattern?, display? }` | `string`       |
| `Types.Regex(pattern, display?)` | `Types.String({ pattern, display })` 的简写                        | `string`       |
| `Types.Counter`                  | 统计选项重复出现次数（`-vvv` → `3`，默认为 `0`）                   | `number`       |

原生构造函数同样可用：`String` 透传原始字符串，`Number` 解析有限数字（空字符串和 `NaN` 会抛 `ValidationError`），`Boolean` 定义支持 `--no-*` 取反、默认为 `false` 的布尔选项。

```ts
import { Types, command } from "clerc";

const release = command("release <channel>", {
  args: {
    // Displays <alpha|beta|rc|stable>, auto-completes in shells, exports JSON enum
    channel: Types.Enum("alpha", "beta", "rc", "stable"),
  },
  flags: {
    // Displays <1..65535>, validates inclusive integer bounds
    port: { type: Types.Integer({ min: 1, max: 65_535 }), default: 3000 },
    // Displays >=1, validates integer >= 1
    workers: { type: Types.Integer({ min: 1 }), default: 4 },
    // Displays <0..1>, validates floating-point bounds
    ratio: { type: Types.Number({ min: 0, max: 1 }) },
    // Trims whitespace and enforces length bounds
    token: {
      type: Types.String({ trim: true, nonEmpty: true, minLength: 4 }),
    },
    // Displays <v<major>.<minor>> (or regex literal if label omitted)
    tag: { type: Types.Regex(/^v\d+\.\d+$/, "v<major>.<minor>") },
    // Counts occurrences (-vvv -> 3, defaults to 0)
    verbose: { type: Types.Counter, short: "v" },
  },
  run(ctx) {
    ctx.args.channel;
    //       ^?
    ctx.flags.port;
    //        ^?
    ctx.flags.workers;
    //        ^?
  },
});
```

<CliPlayground demo="types/builtinTypes" />

## Standard Schema v1（Zod / Valibot / ArkType）

直接将 Standard Schema v1 对象传给 `type`：

::: code-group

```ts [Zod v4] no-twoslash
import { command } from "clerc";
import { z } from "zod";

const invite = command("invite <email>", {
  args: {
    email: z.email(),
  },
  flags: {
    role: {
      type: z.enum(["member", "admin"]),
      default: "member",
    },
    ttlHours: {
      type: z.coerce.number().int().min(1).max(168),
      default: 24,
    },
  },
  run(ctx) {
    // ctx.args.email     -> string
    // ctx.flags.role     -> "member" | "admin"
    // ctx.flags.ttlHours -> number
  },
});
```

```ts [Valibot] no-twoslash
import { command } from "clerc";
import * as v from "valibot";

const invite = command("invite <email>", {
  args: {
    email: v.pipe(v.string(), v.email()),
  },
  flags: {
    role: {
      type: v.picklist(["member", "admin"]),
      default: "member",
    },
  },
  run(ctx) {
    // Fully typed from Valibot's output type
  },
});
```

```ts [ArkType] no-twoslash
import { type } from "arktype";
import { command } from "clerc";

const invite = command("invite <email>", {
  args: {
    email: type("string.email"),
  },
  flags: {
    role: {
      type: type("'member' | 'admin'"),
      default: "member",
    },
  },
  run(ctx) {},
});
```

:::

异步 Standard Schema 校验器同样支持。当 Schema 导出了 Standard JSON Schema `enum` 列表（如 `Types.Enum` 和 Zod v4 `z.enum`）时，输入拼错会自动给出相近值建议（`a similar value exists: '...'`）。

## 自定义解析函数

任意 `(raw: string) => T` 函数都可作为类型。校验失败时抛出 `Error` 即可转为 `ValidationError`；设置 `.display` 可自定义 `--help` 中显示的类型占位符：

```ts
import type { TypeFunction } from "clerc";
import { command } from "clerc";

const parseKeyValue: TypeFunction<[string, string]> = (raw) => {
  const eq = raw.indexOf("=");
  if (eq <= 0) {
    throw new Error("expected KEY=VALUE format");
  }

  return [raw.slice(0, eq), raw.slice(eq + 1)];
};
parseKeyValue.display = "KEY=VALUE";

const envCmd = command("env", {
  flags: {
    define: {
      type: parseKeyValue,
      multiple: true,
      short: "D",
      description: "Define build constants",
    },
  },
  run(ctx) {
    ctx.flags.define;
    //        ^?
  },
});
```

<CliPlayground demo="types/customParser" />
