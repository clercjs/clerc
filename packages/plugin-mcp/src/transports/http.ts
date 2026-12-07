import { once } from "node:events";
import { createServer } from "node:http";
import process from "node:process";

import {
  localhostHostValidation,
  localhostOriginValidation,
  toNodeHandler,
} from "@modelcontextprotocol/node";
import type { McpServerFactory } from "@modelcontextprotocol/server";
import { createMcpHandler } from "@modelcontextprotocol/server";

export async function http(
  factory: McpServerFactory,
  port: number,
): Promise<void> {
  const handler = createMcpHandler(factory);
  const handle = toNodeHandler(handler);
  const validHost = localhostHostValidation();
  const validOrigin = localhostOriginValidation();
  const server = createServer((req, res) => {
    if (!validHost(req, res) || !validOrigin(req, res)) {
      return;
    }
    if (new URL(req.url ?? "/", "http://localhost").pathname === "/mcp") {
      void handle(req, res);
    } else {
      res.writeHead(404).end();
    }
  });

  function close(): void {
    process.off("SIGINT", close).off("SIGTERM", close);
    void handler.close();
    server.close();
    server.closeAllConnections();
  }
  process.once("SIGINT", close).once("SIGTERM", close);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(port, "127.0.0.1", resolve);
  });
  console.error(`MCP server listening on http://127.0.0.1:${port}/mcp`);
  await once(server, "close");
}
