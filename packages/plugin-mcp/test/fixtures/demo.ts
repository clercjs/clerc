import { cli, command } from "clerc";

import { mcp } from "../../src";

await cli({
  name: "demo",
  description: "A demo CLI served over MCP",
  version: "0.0.0",
  commands: [
    command("greet <name>", {
      description: "Greet someone",
      args: { name: { description: "Who to greet" } },
      flags: {
        shout: { type: Boolean, description: "Uppercase the greeting" },
        times: {
          type: Number,
          default: 1,
          description: "How many times to greet",
        },
      },
      meta: { mcp: { readOnly: true } },
      run: ({ args, flags }) => {
        const greeting = `Hello, ${args.name}!`;
        for (let i = 0; i < flags.times; i++) {
          console.log(flags.shout ? greeting.toUpperCase() : greeting);
        }
      },
    }),
    command("sum <numbers...>", {
      description: "Add numbers together",
      args: { numbers: { type: Number, description: "Numbers to add" } },
      meta: { mcp: { readOnly: true } },
      run: ({ args }) =>
        console.log(args.numbers.reduce((total, number) => total + number, 0)),
    }),
    mcp(),
  ],
}).runMain();
