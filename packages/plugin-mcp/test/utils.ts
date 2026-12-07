import { fileURLToPath } from "node:url";

import type { CallToolResult } from "@modelcontextprotocol/client";
import type { Cli, Command } from "clerc";
import { cli, command } from "clerc";

import type { McpOptions } from "../src";
import { mcp } from "../src";

export const fixture = fileURLToPath(
  new URL("./fixtures/cli.ts", import.meta.url),
);
export const loader = fileURLToPath(
  new URL("./fixtures/loader.ts", import.meta.url),
);

export const createCli = (options?: McpOptions, extra: Command[] = []): Cli =>
  cli("[files...]", {
    name: "demo",
    description: "Demo CLI",
    version: "1.0.0",
    flags: { verbose: { type: Boolean, description: "Verbose output" } },
    run: ({ args }) => console.log(args.files.join(",")),
    commands: [
      mcp(options),
      command("echo <first> [rest...]", {
        description: "Print the parsed input",
        aliases: "e",
        flags: {
          upper: { type: Boolean, description: "Uppercase output" },
          times: { type: Number, default: 1 },
          tag: { type: String, multiple: true },
        },
        meta: { mcp: { readOnly: true } },
        run: ({ args, flags }) =>
          console.log(JSON.stringify({ parameters: args, flags })),
      }),
      command("remote add <name>", {
        description: "Add a remote",
        run: () => {},
      }),
      command("secret", {
        description: "Never exposed",
        meta: { mcp: { enabled: false } },
        run: () => {},
      }),
      command("internal", {
        description: "Hidden from help",
        hidden: true,
        run: () => {},
      }),
      command("hidden", {
        description: "Hidden from help but exposed",
        hidden: true,
        meta: { mcp: { enabled: true, name: "custom" } },
        run: () => {},
      }),
      command("fail", {
        description: "Throw an error",
        run: () => {
          throw new Error("Something broke");
        },
      }),
      ...extra,
    ],
  });

export const textOf = ({ content }: CallToolResult): string =>
  content.map((block) => (block.type === "text" ? block.text : "")).join("");
