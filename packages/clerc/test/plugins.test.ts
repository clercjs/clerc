import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import { UnknownFlagError, command, middleware, verbosity } from "../src";

describe("built-in strict flags & verbosity() middleware", () => {
  it("rejects unknown flags natively with suggestions and never blocks --help", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [command("build", { flags: { output: String }, run() {} })],
    });

    const helpRes = await app.run(["build", "--help", "--outpt"], { terminal });

    expect(helpRes.ok).toBeTruthy();
    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "test build v1.0.0

      Usage:
        test build [options]

      Options:
            --output <string>

      Global Options:
        -h, --help              Show help
      "
    `);

    terminal.clear();
    const errRes = await app.run(["build", "--outpt"], { terminal });

    expect(errRes.ok).toBeFalsy();
    expect(errRes.exitCode).toBe(2);
    expect(terminal.stderrText()).toMatchInlineSnapshot(`
      "error unexpected option: '--outpt'

        tip a similar option exists: '--output'

            For more information, try 'test build --help'.
      "
    `);
  });

  it("does not register -q/--quiet or -v/--verbose by default", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [command("ping", { run() {} })],
    });

    await expect(
      app.run(["ping", "-q"], { terminal, throwOnError: true }),
    ).rejects.toThrow(UnknownFlagError);
    await expect(
      app.run(["ping", "-v"], { terminal, throwOnError: true }),
    ).rejects.toThrow(UnknownFlagError);
  });

  it("wires -q/--quiet and -v/--verbose via verbosity() middleware with typed flags and custom levels", async () => {
    const terminal = createMemoryTerminal();
    const withVerbosity = verbosity();
    let seenFlags: { quiet: boolean; verbose: number } | undefined;

    const app = createTestCli({
      use: [
        withVerbosity,
        middleware(async (ctx, next) => {
          ctx.log.debug("mw-debug");
          await next();
        }),
      ],
      commands: [
        command("check", {
          use: [withVerbosity],
          deprecated: "old command",
          run(ctx) {
            seenFlags = { quiet: ctx.flags.quiet, verbose: ctx.flags.verbose };
            ctx.log.info("info-msg");
            ctx.log.debug("debug-msg");
          },
        }),
      ],
    });

    await app.run(["check"], { terminal });

    expect(seenFlags).toEqual({ quiet: false, verbose: 0 });
    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      " info info-msg
      "
    `);
    expect(terminal.stderrText()).toMatchInlineSnapshot(
      `
      " warn Command 'check' is deprecated: old command
      "
    `,
    );

    terminal.clear();
    await app.run(["check", "-vv"], { terminal });

    expect(seenFlags).toEqual({ quiet: false, verbose: 2 });
    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "debug mw-debug
       info info-msg
      debug debug-msg
      "
    `);

    terminal.clear();
    await app.run(["check", "-q"], { terminal });

    expect(seenFlags).toEqual({ quiet: true, verbose: 0 });
    expect(terminal.stdoutText()).toBe("");
    expect(terminal.stderrText()).toBe("");

    // Custom quietLevel: "silent" suppresses error logs too
    terminal.clear();
    const silentApp = createTestCli({
      use: [verbosity({ quietLevel: "silent" })],
      commands: [
        command("fail", {
          run(ctx) {
            ctx.log.error("should-be-hidden");
          },
        }),
      ],
    });
    await silentApp.run(["fail", "-q"], { terminal });

    expect(terminal.stderrText()).toBe("");
  });
});
