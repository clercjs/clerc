import { resolve } from "node:path";

import type { McpServer } from "@modelcontextprotocol/server";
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
  if (typeof process === "undefined") {
    return ["node"];
  }
  const [, script] = process.argv;
  const execArgv = process.execArgv.filter(
    (arg) => !PARENT_ONLY_EXEC_ARG_RE.test(arg),
  );

  return script && script !== process.execPath
    ? [process.execPath, ...execArgv, script]
    : [process.execPath];
}

function formatClientConfig(options: {
  readonly name: string;
  readonly bin: readonly string[];
  readonly http: boolean;
  readonly port: number;
  readonly cwd: string | undefined;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly readOnly: boolean;
}): string {
  const args = [
    "mcp",
    ...(options.cwd === undefined ? [] : [`--cwd=${resolve(options.cwd)}`]),
    ...options.include.map((commandName) => `--include=${commandName}`),
    ...options.exclude.map((commandName) => `--exclude=${commandName}`),
    ...(options.readOnly ? ["--read-only"] : []),
  ];
  const server = options.http
    ? { type: "http", url: `http://127.0.0.1:${options.port}/mcp` }
    : { command: options.bin[0], args: [...options.bin.slice(1), ...args] };

  return JSON.stringify({ mcpServers: { [options.name]: server } }, null, 2);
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
      const { include, exclude } = flags;

      if (flags.printConfig) {
        terminal.stdout.writeLine(
          formatClientConfig({
            name: model.meta.name,
            bin,
            http: flags.http,
            port: flags.port,
            cwd: flags.cwd,
            include,
            exclude,
            readOnly: flags.readOnly,
          }),
        );

        return;
      }

      const tools = createTools(model, options, {
        include,
        exclude,
        readOnly: flags.readOnly,
      });
      const execute = (argv: string[], signal: AbortSignal) =>
        spawnCommand(bin, argv, { cwd: flags.cwd, env: options.env, signal });
      const factory = async (): Promise<McpServer> =>
        createServer(model, tools, options, execute);

      await (flags.http
        ? serveHttp(factory, flags.port, (url) =>
            terminal.stderr.writeLine(`MCP server listening on ${url}`),
          )
        : serveStdio(factory));
    },
  });
