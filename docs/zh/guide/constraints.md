---
title: 约束
---

# 约束

在 `flags` 中用 `oneOf`、`exclusive`、`together`、`atLeastOne` 声明选项关系，用 `check` 编写跨字段取值校验。一份定义同时驱动 **TypeScript 可辨识联合类型收窄**、运行期校验、`--help` 标签与 Shell 补全过滤。

## 选项约束组合子

将组合子直接传给 `flags`，或在数组 `[...]` 中与普通选项对象、`group()` 混用：

```ts
import { Types, command, exclusive, group, oneOf, together } from "clerc";

const serve = command("serve <env>", {
  args: { env: Types.Enum("staging", "prod") },
  flags: [
    oneOf(
      { token: { type: String, required: true, env: "ACME_TOKEN" } },
      { tokenFile: { type: String, required: true, env: "ACME_TOKEN_FILE" } },
    ),
    exclusive({ json: Boolean }, { yaml: Boolean }),
    group(
      "TLS Options",
      together({
        tlsKey: { type: String, required: true },
        tlsCert: { type: String, required: true },
      }),
    ),
  ],
  run(ctx) {
    // oneOf narrows tokenFile to `string` when token is undefined
    const auth = ctx.flags.token ?? ctx.flags.tokenFile;
    //    ^?

    // together narrows tlsKey to `string` once tlsCert is checked
    if (ctx.flags.tlsCert) {
      ctx.flags.tlsKey;
      //        ^?
    }
  },
});
```

| 组合子                             | 运行期语义                         | TypeScript 类型收窄                      |
| ---------------------------------- | ---------------------------------- | ---------------------------------------- |
| `oneOf(branch1, branch2, ...)`     | 必须且只能激活其中一个分支。       | 各分支构成的可辨识联合类型。             |
| `exclusive(branch1, branch2, ...)` | 至多激活一个分支（也可全不传）。   | 各激活分支与全未传分支的可辨识联合类型。 |
| `together(flags)`                  | 组内选项必须同时提供，或全部不传。 | “全部存在”与“全部未传”的联合类型。       |
| `atLeastOne(flags)`                | 组内至少需要提供一个选项。         | 常规选项推导类型。                       |

所有组合子都支持不可变链式调用 `.message(text)` 与 `.hints(...hints)` 自定义报错文案与提示：

```ts
import { exclusive } from "clerc";

const format = exclusive({ json: Boolean }, { yaml: Boolean })
  .message("choose only one output format")
  .hints("pass either '--json' or '--yaml'");
```

<CliPlayground demo="constraints/flagConstraints" />

## 跨字段检查（`check`）

涉及具体取值或同时横跨 `args` 与 `flags` 的规则，可在 `command()`、`middleware()` 或 `cli()` 上配置 `check`（单个函数或函数数组）。校验函数接收 `{ args, flags, provided, terminal }`，返回错误提示字符串、`{ message, detail?, hints? }` 对象或 `undefined`：

```ts
import { cli, command, exclusive } from "clerc";

const listen = command("listen", {
  flags: {
    port: {
      type: Number,
      short: "p",
      default: 3000,
      description: "Port to listen on (below 1024 requires --sudo)",
    },
    sudo: {
      type: Boolean,
      description: "Allow privileged ports",
    },
  },
  check({ flags }) {
    if (flags.port < 1024 && !flags.sudo) {
      return {
        message: "ports below 1024 require '--sudo'",
        hints: [`pass '--sudo' or choose a port >= 1024`],
      };
    }
  },
  run({ flags, log }) {
    log.success(`Listening on port ${flags.port}`);
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  flags: exclusive({ json: Boolean }, { yaml: Boolean }),
  commands: [listen],
});
```

<CliPlayground demo="constraints/customChecks" />

## 执行顺序与生态联动

约束与 `check` 在参数/选项解析、环境变量回退、必填检查及类型转换**之后**，middleware 与 `run()` **之前**执行。

::: info `--help` 与 `--version`
`--help` 与 `--version` 在约束校验之前处理。
:::

- **报错**：校验失败抛出 `ConstraintError`（`code: "ERR_CONSTRAINT"`，退出码 `2`），附带关联环境变量提示与当前命令的 `usage` 行。
- **`--help`**：约束内联显示在选项旁（`[conflicts: --yaml]`、`[with: --tls-cert]`）或分组标题上（`TLS OPTIONS  [together]`）。
- **`@clerc/plugin-completions`**：伙伴选项出现后，`exclusive` 与 `oneOf` 自动隐藏冲突选项。
- **`@clerc/plugin-mcp`**：工具调用执行相同校验，失败时返回工具错误。
