import { PassThrough } from "node:stream";

import { createMemoryTerminal } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import { createLogger } from "../src";
import { confirm, select, text } from "../src/prompts";

describe("@clerc/logger", () => {
  it("renders right-aligned word labels, variadic details, child scopes, and isomorphic log.box.* panels", () => {
    const unicodeTerm = createMemoryTerminal({ color: false, unicode: true });
    const log = createLogger({ terminal: unicodeTerm, level: "debug" });

    log.step("Building", "entry: src/index.ts", "minify: true");
    log.info("Found 3 files");
    log.success("Built", "12ms");
    log.warn("Deprecated option");
    log.error("Build failed", "syntax error");
    log.child("db").child("migrate").debug("Query took 1.2ms");

    expect(unicodeTerm.stdoutText()).toMatchInlineSnapshot(`
      " step Building
            │ entry: src/index.ts
            │ minify: true
       info Found 3 files
       done Built
            │ 12ms
      debug db:migrate › Query took 1.2ms"
    `);
    expect(unicodeTerm.stderrText()).toMatchInlineSnapshot(`
      " warn Deprecated option
      error Build failed
            │ syntax error"
    `);

    const boxTerm = createMemoryTerminal({ color: false, unicode: true });
    const boxLog = createLogger({ terminal: boxTerm });
    boxLog.box.info(
      "Dry run",
      "No remote resources mutated.",
      "Pass --confirm to publish.",
    );
    boxLog.box.warn("Update available", "Run npm i -g test");

    expect(boxTerm.stdoutText()).toMatchInlineSnapshot(`
      " info ╭─ Dry run ──────────────────────╮
            │  No remote resources mutated.  │
            │  Pass --confirm to publish.    │
            ╰────────────────────────────────╯"
    `);
    expect(boxTerm.stderrText()).toMatchInlineSnapshot(`
      " warn ╭─ Update available ───╮
            │  Run npm i -g test   │
            ╰──────────────────────╯"
    `);

    boxTerm.clear();
    boxLog.box.error(new TypeError("Invalid port"));

    expect(boxTerm.stderrText()).toMatch(/^error ╭─ Invalid port /);
    expect(boxTerm.stderrText()).toContain("│  TypeError: Invalid port");

    const asciiTerm = createMemoryTerminal({ color: false, unicode: false });
    const asciiLog = createLogger({ terminal: asciiTerm });
    asciiLog.box.step("ASCII title", "ASCII body");

    expect(asciiTerm.stdoutText()).toMatchInlineSnapshot(`
      " step +- ASCII title --+
            |  ASCII body    |
            +----------------+"
    `);
  });

  it("formats Error chains cleanly and inspects objects via node:util", () => {
    const term = createMemoryTerminal({ color: false });
    const log = createLogger({ terminal: term, level: "debug" });

    log.debug("Resolved config", { port: 3000, nested: { ok: true } });
    log.error(
      new TypeError("Invalid port", {
        cause: new Error("PORT env malformed"),
      }),
    );

    expect(term.stdoutText()).toMatchInlineSnapshot(`
      "debug Resolved config
            │ { port: 3000, nested: { ok: true } }"
    `);
    expect(term.stderrText()).toContain("error Invalid port");
    expect(term.stderrText()).toContain("│ TypeError: Invalid port");
    expect(term.stderrText()).toContain("│   at ");
    expect(term.stderrText()).toContain(
      "│ Caused by: Error: PORT env malformed",
    );
    expect(term.stderrText()).not.toContain("[cause]");
  });

  it("supports mutable properties, streaming .line(), reusable explicit spinner(), and auto task()", async () => {
    const term = createMemoryTerminal({ color: false });
    const log = createLogger({ terminal: term, level: "warn" });

    const mutedStep = log.step("Hidden");
    mutedStep.line("Should not appear");

    expect(term.stdoutText()).toBe("");

    const warnEntry = log.warn("Preflight warnings", "Initial check");
    warnEntry.line("Slow upstream response", "Line A\nLine B");

    expect(term.stderrText()).toMatchInlineSnapshot(`
      " warn Preflight warnings
            │ Initial check
            │ Slow upstream response
            │ Line A
            │ Line B"
    `);

    log.level = "info";
    const spin = log.spinner();
    spin.start("Phase 1");
    spin.message("checking");
    spin.stop("Phase 1 done");
    spin.start("Phase 2");
    spin.stop("Phase 2 done");

    expect(term.stdoutText()).toMatchInlineSnapshot(`
      " step Phase 1
            │ checking
       done Phase 1 done
       step Phase 2
       done Phase 2 done"
    `);

    term.clear();
    const out = await log.task("Bundling...", async (s) => {
      s.message("2 chunks");

      return "Bundled in 40ms";
    });

    expect(out).toBe("Bundled in 40ms");
    expect(term.stdoutText()).toMatchInlineSnapshot(`
      " step Bundling...
            │ 2 chunks
       done Bundled in 40ms"
    `);

    term.clear();

    await expect(
      log.task("Deploying...", async () => {
        throw new Error("Connection reset");
      }),
    ).rejects.toThrow("Connection reset");

    expect(term.stderrText()).toBe("");

    term.clear();

    await expect(
      log.task(
        "Deploying...",
        async () => {
          throw new Error("Connection reset");
        },
        { errorMessage: "Deploy failed" },
      ),
    ).rejects.toThrow("Connection reset");

    expect(term.stderrText()).toBe("error Deploy failed");
  });

  it("guards interactive prompts in non-TTY terminals unless custom streams are provided", async () => {
    const stdinDesc = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    const stdoutDesc = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
    Object.defineProperty(process.stdin, "isTTY", {
      value: false,
      configurable: true,
    });
    Object.defineProperty(process.stdout, "isTTY", {
      value: false,
      configurable: true,
    });

    try {
      await expect(text({ message: "Name?" })).rejects.toThrow(
        "Interactive prompts require a TTY terminal",
      );
      await expect(confirm({ message: "Continue?" })).rejects.toThrow(
        "Interactive prompts require a TTY terminal",
      );
      await expect(
        select({
          message: "Pick one",
          options: [{ value: "a", label: "A" }],
        }),
      ).rejects.toThrow("Interactive prompts require a TTY terminal");

      const input = new PassThrough();
      const output = new PassThrough();
      const promptPromise = confirm({
        message: "Proceed?",
        initialValue: true,
        input,
        output,
      });
      input.write("\r");
      const answer = await promptPromise;

      expect(answer).toBeTruthy();
    } finally {
      if (stdinDesc) {
        Object.defineProperty(process.stdin, "isTTY", stdinDesc);
      } else {
        delete (process.stdin as { isTTY?: boolean }).isTTY;
      }
      if (stdoutDesc) {
        Object.defineProperty(process.stdout, "isTTY", stdoutDesc);
      } else {
        delete (process.stdout as { isTTY?: boolean }).isTTY;
      }
    }
  });
});
