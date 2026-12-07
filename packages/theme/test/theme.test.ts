import { describe, expect, it } from "vitest";

import { createTheme, detectColor, detectUnicode } from "../src";

describe("@clerc/theme", () => {
  it("supports default, override, and plain themes", () => {
    const colored = createTheme(true);
    const overridden = createTheme(true, { flag: [] });
    const plain = createTheme(false);

    expect(colored.brand("acme")).toContain("\u001B[");
    expect(colored.flag("--port")).toContain("\u001B[");
    expect(overridden.flag("--port")).toBe("--port");
    expect(plain.brand("acme")).toBe("acme");
  });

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

  it("ignores undefined theme overrides and detects Windows Unicode terminals", () => {
    const withUndefined = createTheme(true, { flag: undefined });
    const defaultColored = createTheme(true);

    expect(withUndefined.flag("--port")).toBe(defaultColored.flag("--port"));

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
});
