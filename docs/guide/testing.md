---
title: Testing
---

# Testing

Test CLIs in memory with `app.run(argv, { terminal })` and `createMemoryTerminal()`.

## Using `createMemoryTerminal()`

`createMemoryTerminal()` creates an isolated in-memory `Terminal` with configurable `env`, `cwd`, `stdin`, `isTTY`, `isInputTTY`, `color`, `unicode`, and `columns`, plus `stdoutText()`, `stderrText()`, and `clear()` helpers:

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

## Asserting Error Instances (`throwOnError`)

Pass `throwOnError: true` to reject with the `ClercError` instance directly:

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

## Inspecting `CliModel`

Call `app.buildModel()` to inspect the CLI model (`meta`, `tree`, `globalFlags`, `groups`) for custom doc generation or metadata checks:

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
