---
title: 值回填
---

# 值回填（`resolve`）

使用 `middleware({ resolve(ctx) })` 从外部来源（如配置文件、密钥库或交互式提问）补齐未提供的参数和选项。该钩子在 CLI 和环境变量解析之后，默认值、必填检查、约束和 `check()` 之前运行。

::: info 优先级规则
取值严格按 `CLI > env > resolve 钩子（按注册顺序）> default` 生效；已在 CLI 或 `env` 中提供的字段不会被覆盖。
:::

## 从配置文件加载默认值

读取当前已解析的 `--config` 选项，跳过已由命令行或环境变量传入的字段，并用 `ctx.validateFlag` 按命令 Schema 校验候选值：

```ts
import { readFile } from "node:fs/promises";

import { ClercError, cli, command, middleware } from "clerc";

const withConfigFile = middleware({
  flags: {
    config: { type: String, default: "acme.json" },
  },
  async resolve(ctx) {
    const file = ctx.flags.config ?? "acme.json";
    const data = JSON.parse(await readFile(file, "utf8")) as Record<
      string,
      unknown
    >;

    const flags: Record<string, unknown> = {};
    for (const desc of ctx.descriptors.flags) {
      if (ctx.provided.flags.has(desc.name) || !(desc.name in data)) {
        continue;
      }
      const check = await ctx.validateFlag(desc.name, data[desc.name]);
      if (!check.ok) {
        throw new ClercError(
          `invalid '${desc.name}' in ${file}: ${check.message}`,
        );
      }
      flags[desc.name] = check.value;
    }

    return { flags };
  },
});

const serve = command("serve", {
  flags: {
    port: { type: Number, default: 3000 },
  },
  run(ctx) {
    ctx.log.info(`Listening on ${ctx.flags.port}`);
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  use: [withConfigFile],
  commands: [serve],
});
```

返回 `{ flags, args }`（两者均可选），或返回 `undefined` 表示不修改输入。

## `ResolveContext` 属性与方法

| 属性 / 方法                       | 说明                                                    |
| --------------------------------- | ------------------------------------------------------- |
| `ctx.flags` / `ctx.args`          | 已从 CLI、环境变量及前序 `resolve` 钩子解析出的部分值。 |
| `ctx.provided.flags` / `.args`    | 已提供值的字段名集合（`ReadonlySet<string>`）。         |
| `ctx.missing.flags` / `.args`     | 当前仍缺失的必填选项和参数描述符列表。                  |
| `ctx.descriptors.flags` / `.args` | 命中命令上的全部选项与参数描述符列表。                  |
| `ctx.validateFlag(name, value)`   | 按选项 Schema 校验并转换候选值。                        |
| `ctx.validateArg(name, value)`    | 按位置参数 Schema 校验并转换候选值。                    |
| `ctx.terminal` / `ctx.log`        | 当前运行的 `Terminal` 与 `Logger`。                     |
| `ctx.exit(code?)`                 | 以指定退出码提前退出（例如用户取消输入时传入 `130`）。  |

::: tip 交互式缺参提问
[`@clerc/plugin-prompts`](/zh/packages/plugin-prompts) 即基于 `resolve()` 构建，在交互终端缺少必填参数或选项时自动触发提问。
:::
