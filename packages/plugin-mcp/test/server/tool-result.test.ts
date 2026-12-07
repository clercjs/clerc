import { describe, expect, it } from "vitest";

import { toToolResult } from "../../src/server/tool-result";

describe("toToolResult", () => {
  it("returns the output", () => {
    expect(
      toToolResult({ stdout: "ok\n", stderr: "", exitCode: 0 }, 100),
    ).toEqual({
      content: [{ type: "text", text: "ok" }],
      isError: false,
    });
  });

  it("reports stderr and the exit code without colors", () => {
    expect(
      toToolResult(
        {
          stdout: "partial\n",
          stderr: "\u001B[31mboom\u001B[39m\n",
          exitCode: 3,
        },
        100,
      ),
    ).toEqual({
      content: [
        { type: "text", text: "partial\n\n[stderr]\nboom\n\n[exit code 3]" },
      ],
      isError: true,
    });
  });

  it("reports signals and empty output", () => {
    expect(
      toToolResult(
        { stdout: "", stderr: "", exitCode: null, signal: "SIGTERM" },
        100,
      ).content,
    ).toEqual([{ type: "text", text: "[killed by SIGTERM]" }]);
    expect(
      toToolResult({ stdout: "", stderr: "", exitCode: 0 }, 100).content,
    ).toEqual([{ type: "text", text: "(no output)" }]);
  });

  it("truncates long output", () => {
    expect(
      toToolResult(
        { stdout: "a".repeat(50) + "b".repeat(50), stderr: "", exitCode: 0 },
        20,
      ).content,
    ).toEqual([
      {
        type: "text",
        text: `${"a".repeat(10)}\n\n[... 80 characters truncated, narrow the command to see more ...]\n\n${"b".repeat(10)}`,
      },
    ]);
  });
});
