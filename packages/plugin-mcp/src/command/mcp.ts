import process from "node:process";

import type { McpServer } from "@modelcontextprotocol/server";
import type { Command } from "clerc";
import { command } from "clerc";

import { createRunner } from "../runners/create-runner";
import { createServer } from "../server/create-server";
import { createTools } from "../tools/create-tools";
import { http } from "../transports/http";
import { stdio } from "../transports/stdio";
import type { McpOptions } from "../types";
import { clientConfig } from "./client-config";
import { defaultBin } from "./default-bin";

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
    meta: { mcp: { enabled: false } },
    run: async ({ flags, model, run, terminal }) => {
      const bin = options.bin ?? defaultBin();
      const { include, exclude } = flags;

      if (flags.printConfig) {
        terminal.stdout(
          clientConfig({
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

      if (flags.cwd !== undefined) {
        process.chdir(flags.cwd);
      }
      const tools = createTools(model, options, {
        include,
        exclude,
        readOnly: flags.readOnly,
      });
      const runner = createRunner(options, bin, run);
      const factory = async (): Promise<McpServer> =>
        createServer(model, tools, options, runner);
      await (flags.http ? http(factory, flags.port) : stdio(factory));
    },
  });
