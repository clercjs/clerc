# @clerc/plugin-mcp

Expose any [Clerc](https://clerc.so1ve.dev) CLI as an [MCP](https://modelcontextprotocol.io) server over stdio or Streamable HTTP.

## Install

```sh
pnpm add @clerc/plugin-mcp
```

## Usage

```ts
import { mcp } from "@clerc/plugin-mcp";
import { cli, command } from "clerc";

await cli({
  name: "demo",
  version: "1.0.0",
  commands: [
    command("greet <name>", {
      description: "Greet someone",
      flags: {
        shout: { type: Boolean, description: "Uppercase the greeting" },
      },
      meta: { mcp: { readOnly: true } },
      run: ({ args, flags }) => {
        const greeting = `Hello, ${args.name}!`;
        console.log(flags.shout ? greeting.toUpperCase() : greeting);
      },
    }),
    mcp(),
  ],
}).runMain();
```

`demo mcp` starts the server over stdio. `demo mcp --print-config` prints the client configuration to paste into an MCP client:

```json
{
  "mcpServers": {
    "demo": {
      "command": "/usr/local/bin/node",
      "args": ["/path/to/demo.js", "mcp"]
    }
  }
}
```

Flags of `demo mcp`:

- `--http` serves Streamable HTTP on `127.0.0.1` instead (`--port` defaults to `3000`)
- `--cwd <dir>` sets the working directory for commands
- `--include` and `--exclude` filter exposed commands (a name also covers subcommands)
- `--read-only` exposes only commands annotated with `meta.mcp.readOnly: true`

See the [documentation](https://clerc.so1ve.dev/official-plugins/plugin-mcp.html) for `meta.mcp` annotations, field schema overrides, and `McpOptions`.

## License

[MIT](../../LICENSE). Made with ❤️ by [Clercjs Team](https://github.com/clercjs).
