import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { Writable } from "node:stream";

import {
  localhostHostValidation,
  localhostOriginValidation,
  toNodeHandler,
} from "@modelcontextprotocol/node";
import type { McpServerFactory } from "@modelcontextprotocol/server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  StdioServerTransport,
  serveStdio as startStdio,
} from "@modelcontextprotocol/server/stdio";

export async function serveStdio(factory: McpServerFactory): Promise<void> {
  // Inline runs replace process.stdout.write to capture command output, so protocol messages keep the original.
  const write = process.stdout.write.bind(process.stdout);
  const stdout = new Writable({
    write: (chunk: Uint8Array, _encoding, callback) => write(chunk, callback),
  });
  process.stdout.on("error", (error: Error) => stdout.destroy(error));

  const transport = new StdioServerTransport(process.stdin, stdout);
  startStdio(factory, { transport });

  const { onclose } = transport;
  await new Promise<void>((resolve) => {
    transport.onclose = () => {
      onclose?.();
      resolve();
    };
  });
}

export async function serveHttp(
  factory: McpServerFactory,
  port: number,
  onListening?: (url: string) => void,
): Promise<void> {
  const handler = createMcpHandler(factory);
  const handle = toNodeHandler(handler);
  const validHost = localhostHostValidation();
  const validOrigin = localhostOriginValidation();
  const server = createHttpServer((req, res) => {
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
  onListening?.(`http://127.0.0.1:${port}/mcp`);
  await once(server, "close");
}
