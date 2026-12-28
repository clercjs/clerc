import { resolve } from "node:path";

import type { Command } from "clerc";
import { command } from "clerc";

import { createServer, spawnCommand } from "./server";
import { createTools } from "./tools";
import { serveHttp, serveStdio } from "./transports";
import type {
  McpCommandMeta,
  McpFieldMeta,
  McpFieldSchema,
  McpOptions,
} from "./types";

declare module "clerc" {
  interface CommandCustomMeta {
    readonly mcp?: McpCommandMeta;
  }
  interface FlagCustomMeta {
    readonly mcp?: McpFieldMeta;
  }
  interface ArgCustomMeta {
    readonly mcp?: McpFieldMeta;
  }
}

export type { McpCommandMeta, McpFieldMeta, McpFieldSchema, McpOptions };

const PARENT_ONLY_EXEC_ARG_RE = /^--(?:inspect|watch)/;

function resolveDefaultBin(): string[] {
  const [, script] = process.argv;
  const execArgv = process.execArgv.filter(
    (arg) => !PARENT_ONLY_EXEC_ARG_RE.test(arg),
  );

  return script && script !== process.execPath
    ? [process.execPath, ...execArgv, script]
    : [process.execPath];
}

interface ClientConfigFlags {
  readonly http: boolean;
  readonly port: number;
  readonly cwd: string | undefined;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly readOnly: boolean;
}

function formatClientConfig(
  name: string,
  bin: readonly string[],
  flags: ClientConfigFlags,
): string {
  const args = [
    "mcp",
    ...(flags.cwd === undefined ? [] : [`--cwd=${resolve(flags.cwd)}`]),
    ...flags.include.map((commandName) => `--include=${commandName}`),
    ...flags.exclude.map((commandName) => `--exclude=${commandName}`),
    ...(flags.readOnly ? ["--read-only"] : []),
  ];
  const server = flags.http
    ? { type: "http", url: `http://127.0.0.1:${flags.port}/mcp` }
    : { command: bin[0], args: [...bin.slice(1), ...args] };

  return JSON.stringify({ mcpServers: { [name]: server } }, null, 2);
}

export const mcp = (options: McpOptions = {}): Command =>
  command("mcp", {
    description: "Start an MCP server that exposes the commands as tools",
    flags: {
      http: {
        type: Boolean,
        description: "Serve over Streamable HTTP instead of stdio",
      },
      port: {
        type: Number,
        default: 3000,
        description: "Port to listen on with --http",
      },
      cwd: { type: String, description: "Working directory for the commands" },
      include: {
        type: String,
        multiple: true,
        delimiter: ",",
        description: "Only expose these commands and their subcommands",
      },
      exclude: {
        type: String,
        multiple: true,
        delimiter: ",",
        description: "Hide these commands and their subcommands",
      },
      readOnly: {
        type: Boolean,
        description: "Only expose commands annotated as read-only",
      },
      printConfig: {
        type: Boolean,
        description: "Print the MCP client configuration",
      },
    },
    inheritGlobalFlags: false,
    meta: { mcp: { enabled: false } },
    async run({ flags, model, terminal }) {
      const bin = options.bin ?? resolveDefaultBin();

      if (flags.printConfig) {
        terminal.stdout.writeLine(
          formatClientConfig(model.meta.name, bin, flags),
        );

        return;
      }

      const tools = createTools(model, options, flags);
      const execute = (argv: string[], signal: AbortSignal) =>
        spawnCommand(bin, argv, { cwd: flags.cwd, env: options.env, signal });
      const factory = () => createServer(model, tools, options, execute);

      await (flags.http
        ? serveHttp(factory, flags.port, (url) =>
            terminal.stderr.writeLine(`MCP server listening on ${url}`),
          )
        : serveStdio(factory));
    },
  });
