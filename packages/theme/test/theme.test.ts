import { describe, expect, it } from "vitest";

import { createTheme } from "../src";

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

  it("ignores undefined theme overrides", () => {
    const withUndefined = createTheme(true, { flag: undefined });
    const defaultColored = createTheme(true);

    expect(withUndefined.flag("--port")).toBe(defaultColored.flag("--port"));
  });
});
