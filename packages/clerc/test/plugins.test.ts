import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import { UnknownFlagError, command, middleware } from "../src";

describe("built-in strict flags & built-in verbosity", () => {
  it("rejects unknown flags natively with suggestions and never blocks --help", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [command("build", { flags: { output: String }, run() {} })],
    });

    const helpRes = await app.run(["build", "--help", "--outpt"], { terminal });

    expect(helpRes.ok).toBeTruthy();
    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "test build v1.0.0

      USAGE
        test build [options]

      OPTIONS
            --output <string>

      GLOBAL OPTIONS
        -q, --quiet             Suppress non-error output
        -v, --verbose           Enable verbose debug logging
        -h, --help              Show help"
    `);

    terminal.clear();
    const errRes = await app.run(["build", "--outpt"], { terminal });

    expect(errRes.ok).toBeFalsy();
    expect(errRes.exitCode).toBe(2);
    expect(terminal.stderrText()).toMatchInlineSnapshot(`
      "error unexpected option: '--outpt'

        tip a similar option exists: '--output'

            For more information, try 'test build --help'."
    `);
  });

  it("wires built-in -q/--quiet and -v/--verbose before middlewares, yields on conflict, and disables via verbosity: false", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      use: [
        middleware(async (ctx, next) => {
          ctx.log.debug("mw-debug");
          await next();
        }),
      ],
      commands: [
        command("check", {
          deprecated: "old command",
          run(ctx) {
            ctx.log.info("info-msg");
            ctx.log.debug("debug-msg");
          },
        }),
        command("bump", {
          flags: {
            targetVersion: {
              type: String,
              short: "v",
              description: "Target ver",
            },
          },
          run(ctx) {
            ctx.log.info(`ver=${ctx.flags.targetVersion ?? "none"}`);
            ctx.log.debug("bump-debug");
          },
        }),
      ],
    });

    await app.run(["check"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`" info info-msg"`);
    expect(terminal.stderrText()).toMatchInlineSnapshot(
      `" warn Command 'check' is deprecated: old command"`,
    );

    terminal.clear();
    await app.run(["check", "-v"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "debug mw-debug
       info info-msg
      debug debug-msg"
    `);

    terminal.clear();
    await app.run(["check", "-q"], { terminal });

    expect(terminal.stdoutText()).toBe("");
    expect(terminal.stderrText()).toBe("");

    terminal.clear();
    await app.run(["bump", "-v", "2.0.0", "--verbose"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "debug mw-debug
       info ver=2.0.0
      debug bump-debug"
    `);

    const noVerbCli = createTestCli({
      verbosity: false,
      commands: [command("ping", { run() {} })],
    });

    await expect(
      noVerbCli.run(["ping", "-v"], { terminal, throwOnError: true }),
    ).rejects.toThrow(UnknownFlagError);
  });
});
