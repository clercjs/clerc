import path from "node:path";

import { createMemoryTerminal } from "@clerc/test-utils";
import { cli, command } from "clerc";
import { describe, expect, it } from "vitest";

import { mcp } from "../../src";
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

  it("opts out of global required flags", async () => {
    const terminal = createMemoryTerminal();
    const app = cli({
      name: "secured",
      version: "1.0.0",
      flags: { token: { type: String, required: true } },
      commands: [command("ping", { run() {} }), mcp({ bin: ["secured"] })],
    });
    const res = await app.run(["mcp", "--print-config"], { terminal });

    expect(res.ok).toBeTruthy();
    expect(JSON.parse(terminal.stdoutText())).toEqual({
      mcpServers: {
        secured: { command: "secured", args: ["mcp"] },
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
