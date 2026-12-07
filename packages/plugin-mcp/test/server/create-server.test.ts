import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Cli } from "clerc";
import { command } from "clerc";
import { describe, expect, it } from "vitest";

import type { McpOptions } from "../../src";
import { inlineRunner } from "../../src/runners/inline";
import { createServer } from "../../src/server/create-server";
import { createTools } from "../../src/tools/create-tools";
import { createCli, textOf } from "../utils";

async function connect(cli: Cli, options: McpOptions = {}): Promise<Client> {
  const model = cli.buildModel();
  const server = await createServer(
    model,
    createTools(model, options),
    options,
    inlineRunner(cli.run),
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);

  return client;
}

describe("mcp server", () => {
  it("describes the commands", async () => {
    const client = await connect(
      createCli({}, [
        command("modify", {
          meta: {
            mcp: { destructive: true, idempotent: false, openWorld: true },
          },
          run: () => {},
        }),
      ]),
    );
    const { tools } = await client.listTools();

    expect(client.getInstructions()).toBe("Demo CLI");
    expect(tools.find((tool) => tool.name === "echo")).toMatchObject({
      title: "demo echo",
      description: "Print the parsed input",
      inputSchema: {
        type: "object",
        properties: {
          first: { type: "string" },
          rest: { type: "array", items: { type: "string" } },
          upper: { type: "boolean", description: "Uppercase output" },
          times: { type: "number", description: "(default: 1)" },
          tag: { type: "array", items: { type: "string" } },
          verbose: { type: "boolean", description: "Verbose output" },
        },
        required: ["first"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    });
    expect(tools.find((tool) => tool.name === "modify")?.annotations).toEqual({
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it("runs commands through the real parser", async () => {
    const client = await connect(createCli());
    const result = await client.callTool({
      name: "echo",
      arguments: {
        first: "-5",
        rest: ["a b", "c=d", "中文"],
        upper: true,
        times: 2,
        tag: ["x", "y"],
        verbose: true,
      },
    });

    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual({
      parameters: { first: "-5", rest: ["a b", "c=d", "中文"] },
      flags: { upper: true, times: 2, tag: ["x", "y"], verbose: true },
    });
    expect(
      textOf(
        await client.callTool({
          name: "demo",
          arguments: { files: ["a", "b"] },
        }),
      ),
    ).toBe("a,b");
  });

  it("reports invalid input and failures", async () => {
    const client = await connect(createCli());

    await expect(
      client.callTool({
        name: "echo",
        arguments: { first: "a", unknown: true },
      }),
    ).resolves.toMatchObject({
      isError: true,
    });
    expect(
      textOf(
        await client.callTool({
          name: "demo",
          arguments: { files: ["echo"] },
        }),
      ),
    ).toBe("echo");
    await expect(
      client.callTool({ name: "fail", arguments: {} }),
    ).resolves.toEqual({
      content: [
        {
          type: "text",
          text: "[stderr]\nerror Something broke\n\n[exit code 1]",
        },
      ],
      isError: true,
    });
  });

  it("lets setup register more tools", async () => {
    const client = await connect(createCli(), {
      setup: (server) => {
        server.registerTool("ping", { description: "Ping" }, () => ({
          content: [{ type: "text", text: "pong" }],
        }));
      },
    });

    expect(textOf(await client.callTool({ name: "ping", arguments: {} }))).toBe(
      "pong",
    );
  });
});
