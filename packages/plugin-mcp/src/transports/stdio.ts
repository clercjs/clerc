import process from "node:process";
import { Writable } from "node:stream";

import type { McpServerFactory } from "@modelcontextprotocol/server";
import {
  StdioServerTransport,
  serveStdio,
} from "@modelcontextprotocol/server/stdio";

export async function stdio(factory: McpServerFactory): Promise<void> {
  // Inline runs replace process.stdout.write to capture command output, so protocol messages keep the original
  const write = process.stdout.write.bind(process.stdout);
  const stdout = new Writable({
    write: (chunk: Uint8Array, _encoding, callback) => write(chunk, callback),
  });
  process.stdout.on("error", (error: Error) => stdout.destroy(error));

  const transport = new StdioServerTransport(process.stdin, stdout);
  serveStdio(factory, { transport });

  const { onclose } = transport;
  await new Promise<void>((resolve) => {
    transport.onclose = () => {
      onclose?.();
      resolve();
    };
  });
}
