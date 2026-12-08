---
title: 测试
---

# 测试

通过 `app.run(argv, { terminal })` 和 `createMemoryTerminal()` 在内存中测试命令、中间件和错误诊断。

## 使用 `createMemoryTerminal()`

`createMemoryTerminal()` 创建隔离的内存 `Terminal`，支持自定义 `env`、`cwd`、`stdin`、`isTTY`、`isInputTTY`、`color`、`unicode` 与 `columns`，并提供 `stdoutText()`、`stderrText()` 和 `clear()` 辅助方法：

```ts
import { Types, cli, command, createMemoryTerminal } from "clerc";
import { expect, test } from "vitest";

const deploy = command("deploy <env>", {
  args: { env: Types.Enum("staging", "prod") },
  flags: {
    token: { type: String, required: true, env: "ACME_TOKEN" },
  },
  run(ctx) {
    ctx.log.success(`Deployed to ${ctx.args.env}`);
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  commands: [deploy],
});

test("deploys using env token and rejects invalid enum", async () => {
  const terminal = createMemoryTerminal({
    env: { ACME_TOKEN: "secret_123" },
  });

  const ok = await app.run(["deploy", "staging"], { terminal });
  expect(ok.ok).toBe(true);
  expect(ok.exitCode).toBe(0);
  expect(terminal.stdoutText()).toContain("Deployed to staging");

  terminal.clear();
  const bad = await app.run(["deploy", "qa"], { terminal });
  expect(bad.ok).toBe(false);
  expect(bad.exitCode).toBe(2);
  expect(terminal.stderrText()).toContain("expected one of: 'staging', 'prod'");
});
```

<CliPlayground demo="testing/memoryTerminal" />

## 直接断言错误实例（`throwOnError`）

传入 `throwOnError: true` 会直接抛出 `ClercError` 实例，便于用 `rejects.toThrow(...)` 断言错误子类：

```ts
import { MissingRequiredFlagError, createMemoryTerminal } from "clerc";
// ---cut-start---
import { expect } from "vitest";

declare const app: import("clerc").Cli;
// ---cut-end---

await expect(
  app.run(["deploy", "prod"], {
    terminal: createMemoryTerminal(),
    throwOnError: true,
  }),
).rejects.toThrow(MissingRequiredFlagError);
```

## 检查 `CliModel`

调用 `app.buildModel()` 获取 CLI 模型（`meta`、`tree`、`globalFlags`、`groups`），用于文档生成或元数据检查：

```ts
import { buildHelpDocument, cli, command } from "clerc";

const app = cli({
  name: "acme",
  version: "2.0.0",
  commands: [
    command("build", {
      description: "Build project",
      run() {},
    }),
  ],
});

const model = app.buildModel();
const helpAst = await buildHelpDocument(model);
// helpAst.commandGroups[0].items -> [{ name: "build", ... }]
```

<CliPlayground demo="testing/inspectModel" />
