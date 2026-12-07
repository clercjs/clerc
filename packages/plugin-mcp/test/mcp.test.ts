import path from "node:path";
import { fileURLToPath } from "node:url";

import { createMemoryTerminal } from "@clerc/test-utils";
import type { CallToolResult } from "@modelcontextprotocol/client";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type { Cli, Command } from "clerc";
import { Types, cli, command, getCommandFlags } from "clerc";
import { describe, expect, it } from "vitest";

import type { McpOptions } from "../src";
import { mcp } from "../src";
import { inlineRunner, spawnRunner } from "../src/runners";
import { buildCommandSchema } from "../src/schema";
import { createServer, toToolResult } from "../src/server";
import { createTools } from "../src/tools";

const fixture = fileURLToPath(new URL("./fixtures/cli.ts", import.meta.url));
const loader = new URL("./fixtures/loader.ts", import.meta.url).href;
const { signal } = new AbortController();

const toJsonSchema = (schema: StandardSchemaWithJSON) =>
  schema["~standard"].jsonSchema.input({ target: "draft-2020-12" });

const textOf = ({ content }: CallToolResult): string =>
  content.map((block) => (block.type === "text" ? block.text : "")).join("");

const createDemoCli = (options?: McpOptions, extra: Command[] = []): Cli =>
  cli("[files...]", {
    name: "demo",
    description: "Demo CLI",
    version: "1.0.0",
    flags: { verbose: { type: Boolean, description: "Verbose output" } },
    run({ args, terminal }) {
      terminal.stdout(args.files.join(","));
    },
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
        run({ args, flags, terminal }) {
          terminal.stdout(JSON.stringify({ parameters: args, flags }));
        },
      }),
      command("remote add <name>", {
        description: "Add a remote",
        run() {},
      }),
      command("secret", {
        description: "Never exposed",
        meta: { mcp: { enabled: false } },
        run() {},
      }),
      command("internal", {
        description: "Hidden from help",
        hidden: true,
        run() {},
      }),
      command("hidden", {
        description: "Hidden from help but exposed",
        hidden: true,
        meta: { mcp: { enabled: true, name: "custom" } },
        run() {},
      }),
      command("fail", {
        description: "Throw an error",
        run() {
          throw new Error("Something broke");
        },
      }),
      ...extra,
    ],
  });

function schemaOf(item: Command) {
  const model = cli({ commands: [item] }).buildModel();
  const node = model.tree.findNode(item.name.split(" "))!;

  return buildCommandSchema(node, getCommandFlags(model, node));
}

async function connectInMemory(
  app: Cli,
  options: McpOptions = {},
): Promise<Client> {
  const model = app.buildModel();
  const server = await createServer(
    model,
    createTools(model, options),
    options,
    inlineRunner(app.run),
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);

  return client;
}

describe("@clerc/plugin-mcp", () => {
  describe("command & client config", () => {
    async function printConfig(argv: string[]): Promise<unknown> {
      const terminal = createMemoryTerminal();
      await createDemoCli({ bin: ["node", "cli.js"] }).run(
        ["mcp", "--print-config", ...argv],
        { terminal },
      );

      return JSON.parse(terminal.stdoutText());
    }

    it("prints stdio and HTTP client configs and opts out of global required flags", async () => {
      await expect(
        printConfig(["--cwd=test", "--include=echo,remote", "--read-only"]),
      ).resolves.toEqual({
        mcpServers: {
          demo: {
            command: "node",
            args: [
              "cli.js",
              "mcp",
              `--cwd=${path.resolve("test")}`,
              "--include=echo",
              "--include=remote",
              "--read-only",
            ],
          },
        },
      });

      await expect(printConfig(["--http", "--port=4000"])).resolves.toEqual({
        mcpServers: {
          demo: { type: "http", url: "http://127.0.0.1:4000/mcp" },
        },
      });

      const terminal = createMemoryTerminal();
      const secured = cli({
        name: "secured",
        version: "1.0.0",
        flags: { token: { type: String, required: true } },
        commands: [command("ping", { run() {} }), mcp({ bin: ["secured"] })],
      });
      const res = await secured.run(["mcp", "--print-config"], { terminal });

      expect(res.ok).toBeTruthy();
      expect(JSON.parse(terminal.stdoutText())).toEqual({
        mcpServers: {
          secured: { command: "secured", args: ["mcp"] },
        },
      });
    });
  });

  describe("schema & argv serialization", () => {
    it("maps flag types, args, field hiding/overrides, global flag shadowing, and rest", () => {
      const { inputSchema } = schemaOf(
        command("build", {
          flags: {
            name: { type: String, description: "Project name" },
            count: { type: Number, default: 1 },
            watch: Boolean,
            verbose: { type: Types.Counter, description: "Verbosity" },
            tags: { type: String, multiple: true },
            format: {
              type: Types.Enum("json", "yaml"),
              description: "Output format",
            },
            token: { type: String, required: true },
          },
        }),
      );

      expect(toJsonSchema(inputSchema)).toMatchObject({
        properties: {
          name: { type: "string", description: "Project name" },
          count: { type: "number", description: "(default: 1)" },
          watch: { type: "boolean" },
          verbose: { type: "integer", minimum: 0, description: "Verbosity" },
          tags: { type: "array", items: { type: "string" } },
          format: {
            type: "string",
            enum: ["json", "yaml"],
            description: "Output format",
          },
          token: { type: "string" },
        },
        required: ["token"],
        additionalProperties: false,
      });

      const copy = schemaOf(
        command("copy <source> [dest] [sizes...]", {
          args: { sizes: { type: Number, description: "Sizes" } },
        }),
      );

      expect(toJsonSchema(copy.inputSchema)).toMatchObject({
        properties: {
          source: { type: "string" },
          dest: { type: "string" },
          sizes: {
            type: "array",
            items: { type: "number" },
            description: "Sizes",
          },
        },
        required: ["source"],
      });

      const deploy = schemaOf(
        command("deploy <env> [region]", {
          args: { region: { meta: { mcp: { enabled: false } } } },
          flags: {
            token: { type: String, meta: { mcp: { enabled: false } } },
            debug: { type: Boolean, hidden: true },
            mode: {
              type: String,
              description: "Deploy mode",
              meta: {
                mcp: { schema: { type: "string", enum: ["fast", "safe"] } },
              },
            },
            strategy: {
              type: String,
              description: "Rollout strategy",
              meta: {
                mcp: {
                  schema: {
                    "~standard": {
                      version: 1,
                      vendor: "test",
                      validate: (value: unknown) => ({ value }),
                      jsonSchema: {
                        input: () => ({
                          $schema:
                            "https://json-schema.org/draft/2020-12/schema",
                          type: "string",
                          enum: ["blue-green", "canary"],
                        }),
                        output: () => ({ type: "string" }),
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      );

      expect(toJsonSchema(deploy.inputSchema).properties).toEqual({
        env: { type: "string" },
        mode: {
          type: "string",
          enum: ["fast", "safe"],
          description: "Deploy mode",
        },
        strategy: {
          type: "string",
          enum: ["blue-green", "canary"],
          description: "Rollout strategy",
        },
      });
      expect(deploy.toArgv({ env: "prod", mode: "safe" })).toEqual([
        "deploy",
        "--mode=safe",
        "prod",
      ]);

      const shadowedModel = cli({
        flags: { verbose: Number, quiet: Boolean },
        commands: [
          command("lint", {
            flags: {
              verbose: { type: Boolean, description: "Command verbose" },
            },
          }),
        ],
      }).buildModel();
      const lintNode = shadowedModel.tree.findNode(["lint"])!;

      expect(
        toJsonSchema(
          buildCommandSchema(lintNode, getCommandFlags(shadowedModel, lintNode))
            .inputSchema,
        ).properties,
      ).toEqual({
        verbose: { type: "boolean", description: "Command verbose" },
        quiet: { type: "boolean" },
      });

      const execSchema = schemaOf(
        command("exec <command>", { stopParsing: "first-positional" }),
      );

      expect(toJsonSchema(execSchema.inputSchema).properties).toHaveProperty(
        "rest",
      );
      expect(
        execSchema.toArgv({ command: "node", rest: ["--version"] }),
      ).toEqual(["exec", "node", "--version"]);
    });

    it("guards field collisions, Object.prototype names, throwing Standard Schemas, and BigInt defaults", () => {
      expect(() =>
        schemaOf(command("greet <name>", { flags: { name: String } })),
      ).toThrow('defines "name" more than once');

      const protoSchema = schemaOf(
        command("fmt", { flags: { toString: String } }),
      );

      expect(toJsonSchema(protoSchema.inputSchema).properties).toHaveProperty(
        "toString",
      );

      const throwingSchema = {
        "~standard": {
          version: 1 as const,
          vendor: "test",
          validate: (v: unknown) => ({ value: String(v) }),
          jsonSchema: {
            input: () => {
              throw new Error("unrepresentable");
            },
          },
        },
      };
      const { inputSchema } = schemaOf(
        command("custom <val>", {
          args: { val: { type: throwingSchema } },
          flags: {
            size: { type: BigInt, default: 10n, description: "Byte size" },
          },
        }),
      );

      expect(toJsonSchema(inputSchema).properties).toMatchObject({
        val: { type: "string" },
        size: { description: "Byte size (default: 10)" },
      });
    });

    it("serializes flags, counters, -- args, and protects dash/subcommand positionals", async () => {
      const { toArgv } = schemaOf(
        command("remote add <name> [urls...]", {
          flags: {
            force: Boolean,
            depth: Number,
            tags: { type: String, multiple: true },
            verbose: Types.Counter,
            dryRun: { type: Boolean, default: true },
          },
        }),
      );

      expect(
        toArgv({
          name: "origin",
          urls: ["https://a", "https://b"],
          force: true,
          depth: -1,
          tags: ["x", "y"],
          verbose: 2,
          dryRun: false,
        }),
      ).toEqual([
        "remote",
        "add",
        "--force=true",
        "--depth=-1",
        "--tags=x",
        "--tags=y",
        "--verbose=2",
        "--dry-run=false",
        "origin",
        "https://a",
        "https://b",
      ]);
      expect(toArgv({ name: "origin" })).toEqual(["remote", "add", "origin"]);
      expect(toArgv({ name: "origin", verbose: 0 })).toEqual([
        "remote",
        "add",
        "--verbose=0",
        "origin",
      ]);
      expect(toArgv({ name: "origin", verbose: 1_000_000 })).toEqual([
        "remote",
        "add",
        "--verbose=1000000",
        "origin",
      ]);

      const ddSchema = schemaOf(command("run <script> -- [args...]", {}));

      expect(
        ddSchema.toArgv({ script: "build", args: ["--watch", "-v"] }),
      ).toEqual(["run", "build", "--", "--watch", "-v"]);
      expect(ddSchema.toArgv({ script: "build" })).toEqual(["run", "build"]);
      expect(() => ddSchema.toArgv({ script: "--force" })).toThrow(
        '"script" cannot start with "-"',
      );

      const rawDd = schemaOf(command("exec <cmd> --", {}));

      expect(() => rawDd.toArgv({ cmd: "-foo" })).toThrow(
        '"cmd" cannot start with "-"',
      );

      const app = cli("[first] [second]", {
        name: "demo",
        commands: [command("build", { run() {} })],
        run({ args, terminal }) {
          terminal.stdout(JSON.stringify(args));
        },
      });
      const model = app.buildModel();
      const node = model.tree.root;
      const rootSchema = buildCommandSchema(node, getCommandFlags(model, node));
      const run = inlineRunner(app.run);

      expect(() => rootSchema.toArgv({ second: "x" })).toThrow(
        '"second" cannot be set without "first"',
      );

      for (const value of ["build", "-5", "--force"]) {
        expect(rootSchema.toArgv({ first: value })).toEqual(["--", value]);
        expect(
          JSON.parse(
            (await run(rootSchema.toArgv({ first: value }), signal)).stdout,
          ),
        ).toMatchObject({ first: value });
      }
    });
  });

  describe("tool selection & result formatting", () => {
    const namesOf = (app: Cli, options: McpOptions = {}, filter = {}) =>
      createTools(app.buildModel(), options, filter).map((tool) => tool.name);

    it("filters exposed tools, globalFlags, and rejects duplicate/invalid names", () => {
      const app = createDemoCli();

      expect(namesOf(app)).toEqual([
        "custom",
        "demo",
        "echo",
        "fail",
        "remote_add",
      ]);
      expect(namesOf(app, { exclude: ["remote"] })).toEqual([
        "custom",
        "demo",
        "echo",
        "fail",
      ]);
      expect(namesOf(app, {}, { include: ["remote", "echo"] })).toEqual([
        "echo",
        "remote_add",
      ]);
      expect(namesOf(app, {}, { include: ["remote_add"] })).toEqual([
        "remote_add",
      ]);
      expect(namesOf(app, {}, { exclude: ["fail", "demo"] })).toEqual([
        "custom",
        "echo",
        "remote_add",
      ]);
      expect(namesOf(app, {}, { readOnly: true })).toEqual(["echo"]);

      const [tool] = createTools(
        app.buildModel(),
        { globalFlags: false },
        { include: ["echo"] },
      );

      expect(toJsonSchema(tool.inputSchema).properties).not.toHaveProperty(
        "verbose",
      );

      expect(() =>
        namesOf(
          createDemoCli({}, [
            command("other", { meta: { mcp: { name: "echo" } }, run() {} }),
          ]),
        ),
      ).toThrow('Duplicate MCP tool name "echo"');
      expect(() =>
        namesOf(
          createDemoCli({}, [
            command("other", {
              meta: { mcp: { name: "has space" } },
              run() {},
            }),
          ]),
        ),
      ).toThrow('Invalid MCP tool name "has space"');
    });

    it("formats stdout/stderr/signals, strips ANSI, and truncates long output", () => {
      expect(
        toToolResult({ stdout: "ok\n", stderr: "", exitCode: 0 }, 100),
      ).toEqual({
        content: [{ type: "text", text: "ok" }],
        isError: false,
      });

      expect(
        toToolResult(
          {
            stdout: "partial\n",
            stderr: "\u001B[31mboom\u001B[39m\n",
            exitCode: 3,
          },
          100,
        ),
      ).toEqual({
        content: [
          { type: "text", text: "partial\n\n[stderr]\nboom\n\n[exit code 3]" },
        ],
        isError: true,
      });

      expect(
        toToolResult(
          { stdout: "", stderr: "", exitCode: null, signal: "SIGTERM" },
          100,
        ).content,
      ).toEqual([{ type: "text", text: "[killed by SIGTERM]" }]);
      expect(
        toToolResult({ stdout: "", stderr: "", exitCode: 0 }, 100).content,
      ).toEqual([{ type: "text", text: "(no output)" }]);
      expect(
        toToolResult(
          { stdout: "a".repeat(50) + "b".repeat(50), stderr: "", exitCode: 0 },
          20,
        ).content,
      ).toEqual([
        {
          type: "text",
          text: `${"a".repeat(10)}\n\n[... 80 characters truncated, narrow the command to see more ...]\n\n${"b".repeat(10)}`,
        },
      ]);
    });
  });

  describe("runners & in-memory server", () => {
    it("isolates concurrent inline runs, reports errors, and recovers after rejection", async () => {
      const gate = Promise.withResolvers<void>();
      const active = Promise.withResolvers<void>();
      const app = cli({
        name: "test",
        version: "0.0.0",
        commands: [
          command("sleep <ms>", {
            args: { ms: Number },
            async run({ args, terminal }) {
              if (args.ms === 50) {
                active.resolve();
                await gate.promise;
              }
              terminal.stdout(`slept ${args.ms}`);
            },
          }),
          command("fail", {
            run() {
              throw new Error("boom");
            },
          }),
        ],
      });
      const run = inlineRunner(app.run);

      const slowRun = run(["sleep", "50"], signal);
      await active.promise;
      const fastRun = run(["sleep", "0"], signal);
      gate.resolve();
      const [slow, fast] = await Promise.all([slowRun, fastRun]);

      expect(slow).toEqual({ stdout: "slept 50\n", stderr: "", exitCode: 0 });
      expect(fast).toEqual({ stdout: "slept 0\n", stderr: "", exitCode: 0 });

      await expect(run(["fail"], signal)).resolves.toEqual({
        stdout: "",
        stderr: "error boom\n",
        exitCode: 1,
      });

      let calls = 0;
      const flaky = inlineRunner(async (_argv, opts) => {
        calls += 1;
        if (calls === 1) {
          throw new Error("unexpected");
        }
        opts?.terminal?.stdout("recovered");

        return { ok: true, exitCode: 0 };
      });

      await expect(flaky(["a"], signal)).rejects.toThrow("unexpected");
      await expect(flaky(["b"], signal)).resolves.toEqual({
        stdout: "recovered\n",
        stderr: "",
        exitCode: 0,
      });
    });

    it("spawns child processes with MCP env and aborts cleanly", async () => {
      const run = spawnRunner([process.execPath, "--import", loader, fixture], {
        EXTRA: "extra",
      });

      await expect(run(["echo", "hello", "world"], signal)).resolves.toEqual({
        stdout: "hello world\n",
        stderr: "",
        exitCode: 0,
        signal: null,
      });
      expect((await run(["env"], signal)).stdout).toBe("1 1 extra\n");
      await expect(run(["fail"], signal)).resolves.toEqual({
        stdout: "partial\n",
        stderr: "\u001B[31mboom\u001B[39m\n",
        exitCode: 3,
        signal: null,
      });

      const controller = new AbortController();
      const aborted = run(["sleep", "10000"], controller.signal);
      controller.abort();

      await expect(aborted).rejects.toThrow(/abort/i);
    });

    it("lists tools, executes through parser, reports errors, and supports setup()", async () => {
      const client = await connectInMemory(
        createDemoCli({}, [
          command("modify", {
            meta: {
              mcp: { destructive: true, idempotent: false, openWorld: true },
            },
            run() {},
          }),
        ]),
      );
      const { tools } = await client.listTools();

      expect(client.getInstructions()).toBe("Demo CLI");
      expect(tools.find((tool) => tool.name === "echo")).toMatchObject({
        title: "demo echo",
        description: "Print the parsed input",
        inputSchema: {
          type: "object",
          properties: {
            first: { type: "string" },
            rest: { type: "array", items: { type: "string" } },
            upper: { type: "boolean", description: "Uppercase output" },
            times: { type: "number", description: "(default: 1)" },
            tag: { type: "array", items: { type: "string" } },
            verbose: { type: "boolean", description: "Verbose output" },
          },
          required: ["first"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      });
      expect(tools.find((tool) => tool.name === "modify")?.annotations).toEqual(
        {
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: true,
        },
      );

      const result = await client.callTool({
        name: "echo",
        arguments: {
          first: "-5",
          rest: ["a b", "c=d", "中文"],
          upper: true,
          times: 2,
          tag: ["x", "y"],
          verbose: true,
        },
      });

      expect(result.isError).toBeFalsy();
      expect(JSON.parse(textOf(result))).toEqual({
        parameters: { first: "-5", rest: ["a b", "c=d", "中文"] },
        flags: { upper: true, times: 2, tag: ["x", "y"], verbose: true },
      });
      expect(
        textOf(
          await client.callTool({
            name: "demo",
            arguments: { files: ["a", "b"] },
          }),
        ),
      ).toBe("a,b");

      await expect(
        client.callTool({
          name: "echo",
          arguments: { first: "a", unknown: true },
        }),
      ).resolves.toMatchObject({ isError: true });
      expect(
        textOf(
          await client.callTool({
            name: "demo",
            arguments: { files: ["echo"] },
          }),
        ),
      ).toBe("echo");
      await expect(
        client.callTool({ name: "fail", arguments: {} }),
      ).resolves.toEqual({
        content: [
          {
            type: "text",
            text: "[stderr]\nerror Something broke\n\n[exit code 1]",
          },
        ],
        isError: true,
      });

      const extended = await connectInMemory(createDemoCli(), {
        setup(server) {
          server.registerTool("ping", { description: "Ping" }, () => ({
            content: [{ type: "text", text: "pong" }],
          }));
        },
      });

      expect(
        textOf(await extended.callTool({ name: "ping", arguments: {} })),
      ).toBe("pong");
    });
  });
});
