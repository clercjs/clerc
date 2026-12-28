import { describe, expect, it } from "vitest";

import {
  createMemoryTerminal,
  createTerminal,
  createTerminalStream,
  detectCI,
  detectColor,
  detectUnicode,
} from "../src";

describe("@clerc/terminal", () => {
  it("delegates color detection to node:tty WriteStream.hasColors", () => {
    expect(detectColor({ NO_COLOR: "1" }, true)).toBeFalsy();
    expect(detectColor({ NODE_DISABLE_COLORS: "1" }, true)).toBeFalsy();
    expect(detectColor({ FORCE_COLOR: "1" }, false)).toBeTruthy();
    expect(detectColor({ FORCE_COLOR: "" }, false)).toBeTruthy();
    expect(detectColor({ FORCE_COLOR: "0" }, true)).toBeFalsy();
    expect(detectColor({ FORCE_COLOR: "false" }, true)).toBeFalsy();
    expect(
      detectColor({ CI: "true", GITHUB_ACTIONS: "true" }, false),
    ).toBeTruthy();
    expect(detectColor({ TERM: "dumb" }, true)).toBeFalsy();
    expect(detectColor({ TERM: "xterm-256color" }, false)).toBeFalsy();
    expect(detectColor({}, true)).toBeTruthy();
    expect(detectColor({ TERM: "" }, true)).toBeTruthy();
    expect(detectColor({}, false)).toBeFalsy();
  });

  it("detects CI environments and exposes isCI on terminals", () => {
    expect(detectCI({})).toBeFalsy();
    expect(detectCI({ CI: "" })).toBeFalsy();
    expect(detectCI({ CI: "0" })).toBeFalsy();
    expect(detectCI({ CI: "false" })).toBeFalsy();
    expect(detectCI({ CI: "FALSE" })).toBeFalsy();
    expect(detectCI({ CI: "false", GITHUB_ACTIONS: "true" })).toBeFalsy();
    expect(detectCI({ CI: "true" })).toBeTruthy();
    expect(detectCI({ CI: "1" })).toBeTruthy();
    expect(detectCI({ GITHUB_ACTIONS: "true" })).toBeTruthy();
    expect(detectCI({ CONTINUOUS_INTEGRATION: "1" })).toBeTruthy();

    expect(createMemoryTerminal().isCI).toBeFalsy();
    expect(createMemoryTerminal({ env: { CI: "true" } }).isCI).toBeTruthy();
    expect(createMemoryTerminal({ env: { CI: "false" } }).isCI).toBeFalsy();
    expect(
      createMemoryTerminal({ env: { CI: "true" }, isCI: false }).isCI,
    ).toBeFalsy();
    expect(
      createTerminal({ env: { GITHUB_ACTIONS: "true" } }).isCI,
    ).toBeTruthy();
    expect(createTerminal({ env: {}, isCI: true }).isCI).toBeTruthy();
  });

  it("detects Windows Unicode terminals", () => {
    const originalPlatform = Object.getOwnPropertyDescriptor(
      process,
      "platform",
    );
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      expect(detectUnicode({ CI: "true" })).toBeTruthy();
      expect(detectUnicode({ TERM_PROGRAM: "Terminus-Sublime" })).toBeTruthy();
      expect(
        detectUnicode({ TERMINAL_EMULATOR: "JetBrains-JediTerm" }),
      ).toBeTruthy();
      expect(detectUnicode({})).toBeFalsy();
    } finally {
      if (originalPlatform) {
        Object.defineProperty(process, "platform", originalPlatform);
      }
    }
  });

  it("exposes raw write and line-oriented writeLine streams consistently across terminals", () => {
    const memory = createMemoryTerminal();

    expect(memory.isTTY).toBeFalsy();
    expect(memory.isInputTTY).toBeFalsy();
    expect(createMemoryTerminal({ isTTY: true }).isInputTTY).toBeTruthy();
    expect(
      createMemoryTerminal({ isTTY: true, stdin: "piped\n" }).isInputTTY,
    ).toBeFalsy();

    memory.stdout.write("");

    expect(memory.stdoutText()).toBe("");
    expect(memory.stdoutLines).toEqual([]);

    memory.stdout.writeLine();

    expect(memory.stdoutText()).toBe("\n");
    expect(memory.stdoutLines).toEqual([""]);

    memory.clear();
    memory.stdout.write("hello");
    memory.stdout.write(" world");

    expect(memory.stdoutText()).toBe("hello world");
    expect(memory.stdoutLines).toEqual(["hello world"]);

    memory.clear();
    memory.stdout.write("line 1\n");
    memory.stdout.writeLine("line 2");
    memory.stderr.writeLine("err");

    expect(memory.stdoutText()).toBe("line 1\nline 2\n");
    expect(memory.stdoutLines).toEqual(["line 1", "line 2"]);
    expect(memory.stderrText()).toBe("err\n");
    expect(memory.stderrLines).toEqual(["err"]);

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    const custom = createTerminal({
      stdout: createTerminalStream((chunk) => {
        stdoutChunks.push(chunk);
      }),
      stderr: createTerminalStream((chunk) => {
        stderrChunks.push(chunk);
      }),
    });

    custom.stdout.write("");
    custom.stdout.write("raw");
    custom.stdout.writeLine("line");
    custom.stderr.writeLine();

    expect(stdoutChunks).toEqual(["", "raw", "line\n"]);
    expect(stderrChunks).toEqual(["\n"]);
  });
});
