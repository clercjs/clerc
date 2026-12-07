import process from "node:process";
import { setTimeout } from "node:timers/promises";

import { cli, command } from "clerc";

import { mcp } from "../../src";

await cli({
  name: "fixture",
  version: "0.0.0",
  commands: [
    mcp({ execute: process.env.INLINE === "1" ? "inline" : "spawn" }),
    command("echo [words...]", {
      description: "Print the words",
      run: ({ args }) => console.log(args.words.join(" ")),
    }),
    command("env", {
      description: "Print the MCP environment variables",
      run: () =>
        console.log(
          `${process.env.CLERC_MCP} ${process.env.NO_COLOR} ${process.env.EXTRA}`,
        ),
    }),
    command("fail", {
      description: "Fail with exit code 3",
      run: () => {
        console.log("partial");
        console.error("\u001B[31mboom\u001B[39m");
        process.exitCode = 3;
      },
    }),
    command("sleep <ms>", {
      description: "Wait before printing",
      args: { ms: Number },
      run: async ({ args }) => {
        await setTimeout(args.ms);
        console.log(`slept ${args.ms}`);
      },
    }),
  ],
}).runMain();
