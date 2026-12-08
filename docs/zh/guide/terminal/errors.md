---
title: 错误处理
---

# 错误处理

解析、参数校验与约束错误默认退出码为 `2`，并附带 `usage` 行和 `--help` 提示；配置错误（`InvalidSchemaError`）与业务 `ClercError` 默认退出码为 `1`。未知命令、未知选项与非法枚举值会自动给出最相近的拼写建议。

## 拼写提示

<CliPlayground demo="errors/typoSuggestions" />

## 内置错误类

所有内置错误都继承自 `ClercError`，携带 `code` 与 `exitCode`：

| 错误类                         | `code`                    | `exitCode` | 触发场景                                                                       |
| ------------------------------ | ------------------------- | ---------- | ------------------------------------------------------------------------------ |
| `UnknownCommandError`          | `ERR_UNKNOWN_COMMAND`     | `2`        | 子命令不匹配任何已注册命令或别名（附带拼写建议）。                             |
| `NoCommandError`               | `ERR_NO_COMMAND`          | `2`        | `help: false` 且无根 `run` 时未传入子命令。                                    |
| `UnknownFlagError`             | `ERR_UNKNOWN_FLAG`        | `2`        | `strictFlags: true` 下出现未知选项（附带拼写建议）。                           |
| `MissingRequiredFlagError`     | `ERR_MISSING_FLAG`        | `2`        | 必填选项既未在命令行传入，也未设置对应环境变量。                               |
| `MissingFlagValueError`        | `ERR_MISSING_FLAG_VALUE`  | `2`        | 取值选项未跟值（若后续词以 `-` 开头，提示 `--flag=-val` 写法）。               |
| `MissingRequiredArgumentError` | `ERR_MISSING_ARGUMENT`    | `2`        | 必填位置参数 `<arg>` 缺失且无环境变量回退。                                    |
| `UnexpectedArgumentError`      | `ERR_UNEXPECTED_ARGUMENT` | `2`        | 传入了超出命令签名的多余位置参数。                                             |
| `ValidationError`              | `ERR_VALIDATION`          | `2`        | 类型转换、Standard Schema 或数组约束（`unique`/`minItems`/`maxItems`）失败。   |
| `ConstraintError`              | `ERR_CONSTRAINT`          | `2`        | 选项约束组合子（`oneOf`/`exclusive`/`together`/`atLeastOne`）或 `check` 失败。 |
| `InvalidSchemaError`           | `ERR_INVALID_SCHEMA`      | `1`        | 命令、参数或选项配置存在冲突或非法项。                                         |
| `ClercError`                   | `ERR_CLI`（默认）         | `1`        | 业务代码中抛出的自定义错误。                                                   |

## 抛出 `ClercError`

在业务代码中抛出 `ClercError` 可输出带 `code`、`exitCode`、`detail`、`hints`、`usage` 与 `cause` 的错误诊断：

```ts
import { ClercError, cli, command } from "clerc";

const publish = command("publish", {
  run() {
    throw new ClercError("not logged in to registry", {
      code: "ERR_AUTH",
      exitCode: 1,
      detail: "No token found in ~/.acmerc or ACME_TOKEN",
      usage: "acme login --registry https://registry.example.com",
    }).addHint("run 'acme login' first or set ACME_TOKEN");
  },
});

const app = cli({
  name: "acme",
  version: "1.0.0",
  commands: [publish],
});
```

<CliPlayground demo="errors/clercError" />

::: tip 堆栈输出与无诊断退出

- 设置 `DEBUG=1` 或将 `ctx.log.level` 设为 `"debug"`（例如搭配 [`verbosity()`](/zh/guide/terminal/verbosity)）会在错误诊断中附带完整堆栈。
- 需要自行打印输出并以指定退出码结束，且跳过错误块和 `onError` 时，调用 `ctx.exit(code)`。见 [上下文](/zh/guide/context#提前退出-ctx-exit)。

:::

## 自定义 `onError`

在 `command()`、`middleware()` 或 `cli()` 上配置 `onError(err, ctx)`。拦截按由内到外的顺序执行（先子命令，再由内向外执行中间件，最后是根 `cli`）。返回 `true` 表示已处理，跳过默认错误输出：

```ts
import { cli } from "clerc";

const app = cli({
  name: "acme",
  version: "1.0.0",
  onError(err, ctx) {
    ctx.log.error("Unhandled failure", Error.isError(err) ? err.message : err);

    return true;
  },
});
```

如需手动格式化错误，可调用 `formatDiagnostic(error, { theme, name, commandPath, verbose, showHelpHint })`。
