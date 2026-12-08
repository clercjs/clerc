---
title: 位置参数
---

# 位置参数

在命令签名中用尖括号 `<必填>` 和方括号 `[可选]` 声明位置参数。

## 签名语法

| 语法            | 含义                       | 默认推导的 `ctx.args` 类型 |
| --------------- | -------------------------- | -------------------------- |
| `<env>`         | 必填单个参数               | `string`                   |
| `[region]`      | 可选单个参数               | `string \| undefined`      |
| `<files...>`    | 必填可变参数（至少 1 个）  | `string[]`                 |
| `[files...]`    | 可选可变参数（0 个或多个） | `string[]`                 |
| `-- [extra...]` | 捕获 `--` 之后的参数       | `string[]`                 |

连字符命名会自动转为 `ctx.args` 上的驼峰属性名（例如 `<out-dir>` 对应 `ctx.args.outDir`）。

```ts
import { command } from "clerc";

const copy = command("copy <source-path> [dest-path] [extra-files...]", {
  args: {
    sourcePath: { description: "Source file" },
    destPath: { default: "./dist", description: "Destination directory" },
    extraFiles: {
      unique: true,
      description: "Additional files to copy",
    },
  },
  run(ctx) {
    ctx.args;
    //  ^?
  },
});
```

::: tip 编译期键名校验
`args` 的键名受命令签名约束，拼错（如 `sourcePth`）会在编译期报错。可变参数还支持 `unique`、`minItems` 与 `maxItems`。
:::

<CliPlayground demo="arguments/signature" />

## 默认值与环境变量回退（`env`）

可选参数支持 `default`（值或工厂函数）；必填和可选参数都支持 `env` 环境变量回退：

```ts
import { command } from "clerc";

// ---cut---
const deploy = command("deploy <token> [region]", {
  args: {
    token: {
      env: "DEPLOY_TOKEN",
      description: "API token (or set DEPLOY_TOKEN)",
    },
    region: {
      default: "us-east-1",
      description: "Target region",
    },
  },
  run(ctx) {
    // If DEPLOY_TOKEN="sec_123" is set in env:
    // $ acme deploy -> ctx.args.token === "sec_123", ctx.args.region === "us-east-1"
    ctx.args.token;
    //       ^?
    ctx.args.region;
    //       ^?
  },
});
```

绑定了 `env` 的必填参数在命令行和环境变量都缺失时，报错会提示对应的环境变量名：

<CliPlayground demo="arguments/envFallback" />

## `--` 分隔符与透传参数

`--` 会停止选项解析，具体行为取决于命令签名：

1. **在 `--` 后声明了参数**（如 `"test [filter] -- [vitest-args...]"`）：`--` 前绑定到 `filter`，`--` 后绑定到 `ctx.args.vitestArgs` 并参与类型校验与 `--help` 生成。
2. **以裸 `--` 结尾**（如 `"run <script> --"`）：`--` 后的内容保留在 `ctx.raw.doubleDash` 中，不绑定到 `ctx.args`。
3. **签名不含 `--`**（如 `"rm <file>"`）：`acme rm -- -weird-name.txt` 将 `-weird-name.txt` 作为 `<file>` 的值。

```ts
import { command } from "clerc";

// ---cut---
const runScript = command("run <script> -- [pass-through...]", {
  run(ctx) {
    // $ acme run build -- --watch --port 4000
    ctx.args.script; // "build"
    ctx.args.passThrough; // ["--watch", "--port", "4000"]
    ctx.raw.doubleDash; // ["--watch", "--port", "4000"]
  },
});
```

<CliPlayground demo="arguments/doubleDash" />
