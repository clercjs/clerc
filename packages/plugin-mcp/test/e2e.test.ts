import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { CallToolResult } from "@modelcontextprotocol/client";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from "@modelcontextprotocol/client/stdio";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/cli.ts", import.meta.url));
const loader = new URL("./fixtures/loader.ts", import.meta.url).href;
const textOf = ({ content }: CallToolResult): string =>
  content.map((block) => (block.type === "text" ? block.text : "")).join("");

const example = fileURLToPath(new URL("./fixtures/demo.ts", import.meta.url));

async function connectStdio(
  args: string[],
  env: Record<string, string> = {},
): Promise<Client> {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", loader, ...args],
      env: { ...getDefaultEnvironment(), ...env },
    }),
  );

  return client;
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();

  return port;
}

describe("stdio", { timeout: 30_000 }, () => {
  it("serves the example CLI", async () => {
    const client = await connectStdio([example, "mcp"]);
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual(["greet", "sum"]);
    await expect(
      client.callTool({
        name: "greet",
        arguments: { name: "Ada", shout: true, times: 2 },
      }),
    ).resolves.toEqual({
      content: [{ type: "text", text: "HELLO, ADA!\nHELLO, ADA!" }],
      isError: false,
    });

    const failed = await client.callTool({
      name: "sum",
      arguments: { numbers: [] },
    });

    expect(failed.isError).toBeTruthy();
    expect(textOf(failed)).toMatch(
      /missing required variadic argument '<numbers\.\.\.>'[\s\S]*\[exit code 2\]$/,
    );

    await client.close();
  });

  it("handles concurrent tool calls over stdio without interfering with protocol messages", async () => {
    const client = await connectStdio([fixture, "mcp"]);
    const slow = client.callTool({ name: "sleep", arguments: { ms: 200 } });
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual([
      "echo",
      "env",
      "fail",
      "sleep",
    ]);
    expect(textOf(await slow)).toBe("slept 200");

    await client.close();
  });

  it("prints a configuration that launches the same CLI", async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [
      "--import",
      loader,
      example,
      "mcp",
      "--print-config",
    ]);

    expect(JSON.parse(stdout)).toEqual({
      mcpServers: {
        demo: {
          command: process.execPath,
          args: ["--import", loader, example, "mcp"],
        },
      },
    });
  });
});

describe("http", { timeout: 30_000 }, () => {
  it("serves over Streamable HTTP and shuts down on SIGINT", async () => {
    const port = await freePort();
    const server = spawn(
      process.execPath,
      ["--import", loader, example, "mcp", "--http", `--port=${port}`],
      {
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    await once(server.stderr, "data");

    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${port}/mcp`),
      ),
    );

    expect(
      textOf(
        await client.callTool({
          name: "sum",
          arguments: { numbers: [1, 2, 3.5] },
        }),
      ),
    ).toBe("6.5");

    await client.close();

    expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);

    server.kill("SIGINT");

    await expect(once(server, "exit")).resolves.toEqual(
      process.platform === "win32" ? [null, "SIGINT"] : [0, null],
    );
  });
});
