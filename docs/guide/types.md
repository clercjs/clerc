---
title: Types
---

# Types

Flags and positional arguments share the same type system. Pass JavaScript constructors (`String`, `Number`, `Boolean`), built-in `Types.*`, custom parser functions, or any [Standard Schema v1](https://standardschema.dev) validator (Zod, Valibot, ArkType).

One schema drives five places:

1. **Runtime validation and transformation** (sync or async)
2. **TypeScript type inference** on `ctx.args` and `ctx.flags`
3. **`--help` placeholders** (e.g. `<staging|prod>`, `<1..65535>`)
4. **Shell completion candidates** (enum values complete in `@clerc/plugin-completions`)
5. **MCP tool `inputSchema`** (via Standard JSON Schema v1 in `@clerc/plugin-mcp`)

## Built-in `Types`

| Helper                           | Options                                                            | Output type       |
| -------------------------------- | ------------------------------------------------------------------ | ----------------- |
| `Types.Enum(...values)`          | One or more literal strings                                        | union of `values` |
| `Types.Integer(options?)`        | `{ min?, max?, display? }`                                         | `number`          |
| `Types.Number(options?)`         | `{ min?, max?, display? }`                                         | `number`          |
| `Types.String(options?)`         | `{ trim?, nonEmpty?, minLength?, maxLength?, pattern?, display? }` | `string`          |
| `Types.Regex(pattern, display?)` | Shorthand for `Types.String({ pattern, display })`                 | `string`          |
| `Types.Counter`                  | Counts repeated flag occurrences (`-vvv` → `3`, default `0`)       | `number`          |

Native constructors also work directly: `String` keeps raw strings, `Number` parses finite numbers (and throws `ValidationError` on empty strings or `NaN`), and `Boolean` creates a negatable flag defaulting to `false`.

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

## Standard Schema v1 (Zod, Valibot, ArkType)

Pass any Standard Schema v1 object directly as `type`:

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

Async Standard Schema validators are supported too. When a schema exposes Standard JSON Schema `enum` values (such as `Types.Enum` or Zod v4 `z.enum`), mistyped input gets a typo suggestion (`a similar value exists: '...'`).

## Custom Parser Functions

Any function `(raw: string) => T` works as a type. Throw an `Error` to fail with a `ValidationError`, and set `.display` to customize the `<placeholder>` in `--help`:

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
