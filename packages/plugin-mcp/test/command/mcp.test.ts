import path from "node:path";

import { createMemoryTerminal } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import { createCli } from "../utils";

describe("mcp command", () => {
  async function printConfig(argv: string[]): Promise<unknown> {
    const terminal = createMemoryTerminal();
    await createCli({ bin: ["node", "cli.js"] }).run(
      ["mcp", "--print-config", ...argv],
      { terminal },
    );

    return JSON.parse(terminal.stdoutText());
  }

  it("prints the stdio client configuration", async () => {
    await expect(
      printConfig(["--cwd=test", "--include=echo,remote", "--read-only"]),
    ).resolves.toEqual({
      mcpServers: {
        demo: {
          command: "node",
          args: [
            "cli.js",
            "mcp",
            `--cwd=${path.resolve("test")}`,
            "--include=echo",
            "--include=remote",
            "--read-only",
          ],
        },
      },
    });
  });

  it("prints the HTTP client configuration", async () => {
    await expect(printConfig(["--http", "--port=4000"])).resolves.toEqual({
      mcpServers: {
        demo: { type: "http", url: "http://127.0.0.1:4000/mcp" },
      },
    });
  });
});
