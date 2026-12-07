import { PassThrough } from "node:stream";

import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import {
  Types,
  atLeastOne,
  command,
  exclusive,
  group,
  middleware,
  oneOf,
  together,
  use,
} from "clerc";
import { describe, expect, it } from "vitest";

import {
  MCP_PROTOCOL_VERSION,
  createMcpHandler,
  listMcpResources,
  listMcpTools,
  mcp,
  serveMcpStdio,
} from "../src";

describe("@clerc/plugin-mcp", () => {
  it("generates typed JSON Schemas from args, flags, Types.*, Standard JSON Schema, and meta.mcp", () => {
    const emailStandardJsonSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "mock-zod",
        validate: (v: unknown) => ({ value: String(v) }),
        jsonSchema: {
          input: () => ({
            $schema: "https://json-schema.org/draft/2020-12/schema",
            type: "string",
            format: "email",
          }),
        },
      },
    };

    const app = createTestCli({
      flags: {
        verbose: {
          type: Types.Counter,
          short: "v",
          description: "Verbosity level",
        },
      },
      commands: [
        mcp(),
        command("deploy <env> [files...]", {
          description: "Deploy application",
          args: {
            env: {
              type: Types.Enum("staging", "prod"),
              description: "Target environment",
            },
          },
          flags: {
            port: {
              type: Types.Integer({ min: 1, max: 65_535 }),
              default: 3000,
              description: "Server port",
            },
            dryRun: { type: Boolean, description: "Preview only" },
            notify: { type: emailStandardJsonSchema, required: true },
            secret: { type: String, hidden: true },
          },
          meta: {
            mcp: { destructive: true },
          },
          run() {},
        }),
        command("db migrate", {
          description: "Run migrations",
          meta: { mcp: { readOnly: false, idempotent: true } },
          run() {},
        }),
        command("internal", { hidden: true, run() {} }),
        command("skipped", { meta: { mcp: { enabled: false } }, run() {} }),
      ],
    });

    const tools = listMcpTools(app.buildModel());

    expect(tools.map((t) => t.name)).toEqual(["deploy", "db_migrate"]);

    const deployTool = tools[0];

    expect(deployTool.annotations).toEqual({ destructiveHint: true });
    expect(deployTool.inputSchema.required).toEqual(["env", "notify"]);
    expect(deployTool.inputSchema.properties).toMatchObject({
      env: {
        type: "string",
        enum: ["staging", "prod"],
        description: "Target environment",
      },
      files: {
        type: "array",
        items: { type: "string" },
      },
      port: {
        type: "integer",
        minimum: 1,
        maximum: 65_535,
        default: 3000,
        description: "Server port",
      },
      dryRun: { type: "boolean", description: "Preview only" },
      notify: { type: "string", format: "email" },
      verbose: { type: "integer", minimum: 0, description: "Verbosity level" },
    });
    expect(deployTool.inputSchema.properties).not.toHaveProperty("secret");
    expect(deployTool.inputSchema.properties).not.toHaveProperty("help");
    expect(deployTool.inputSchema.properties).not.toHaveProperty("version");
  });

  it("executes commands via tools/call through full state middleware + validation pipeline", async () => {
    const authMw = middleware({
      flags: { token: { type: String, default: "guest" } },
      async setup(ctx) {
        return {
          actor: await Promise.resolve(`user:${ctx.flags.token}`),
        };
      },
      async run(ctx, next) {
        ctx.terminal.stdout(`actor=${ctx.state.actor}`);
        await next();
      },
    });

    const app = createTestCli({
      use: [authMw],
      commands: [
        mcp(),
        command("release <channel> -- [extra...]", {
          use: [authMw],
          description: "Publish release",
          args: { channel: Types.Enum("alpha", "beta") },
          flags: {
            tags: { type: String, multiple: true },
            dryRun: Boolean,
            strict: { type: Boolean, default: true, negatable: false },
          },
          run(ctx) {
            ctx.terminal.stdout(
              `released ${ctx.args.channel} dry=${ctx.flags.dryRun} strict=${ctx.flags.strict} tags=${ctx.flags.tags.join(",")} extra=${ctx.args.extra.join(",")}`,
            );
          },
        }),
      ],
    });

    const handler = createMcpHandler({
      model: app.buildModel(),
      invoke: (input, opts) => app.invoke(input, opts),
    });

    const init = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });

    expect(init?.result).toMatchObject({
      protocolVersion: "2025-03-26",
      serverInfo: { name: "test", version: "1.0.0" },
      capabilities: { tools: {}, resources: {} },
    });

    const notification = await handler({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });

    expect(notification).toBeNull();

    const okCall = await handler({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "release",
        arguments: {
          channel: "beta",
          token: "ray",
          dryRun: true,
          strict: false,
          tags: ["v2", "latest"],
          extra: ["--force"],
        },
      },
    });

    expect(okCall?.result).toMatchInlineSnapshot(`
      {
        "content": [
          {
            "text": "actor=user:ray
      released beta dry=true strict=false tags=v2,latest extra=--force",
            "type": "text",
          },
        ],
      }
    `);

    const invalidCall = await handler({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "release",
        arguments: { channel: "invalid" },
      },
    });

    expect(invalidCall?.result).toMatchInlineSnapshot(`
      {
        "content": [
          {
            "text": "error invalid value 'invalid' for '<channel>'
            expected one of: 'alpha', 'beta'

            For more information, try 'test release --help'.",
            "type": "text",
          },
        ],
        "isError": true,
      }
    `);
  });

  it("exposes ANSI-free CLI overview and command help pages as MCP resources", async () => {
    const app = createTestCli({
      commands: [
        mcp(),
        command("db migrate", {
          description: "Run database migrations",
          flags: { force: { type: Boolean, description: "Skip prompt" } },
          run() {},
        }),
      ],
    });

    const resources = listMcpResources(app.buildModel());

    expect(resources.map((r) => r.uri)).toEqual([
      "cli://test/help",
      "cli://test/commands/db/migrate",
    ]);

    const handler = createMcpHandler({
      model: app.buildModel(),
      invoke: (input, opts) => app.invoke(input, opts),
    });

    const rootHelp = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/read",
      params: { uri: "cli://test/help" },
    });

    expect((rootHelp?.result as any).contents[0]).toMatchInlineSnapshot(`
      {
        "mimeType": "text/plain",
        "text": "test v1.0.0
      Test CLI

      USAGE
        test <command> [options]

      COMMANDS
        mcp              Start an MCP stdio server exposing CLI commands as tools
        db
        version          Show version
        help             Show help for a command

      OPTIONS
        -q, --quiet      Suppress non-error output
        -v, --verbose    Enable verbose debug logging
        -V, --version    Show version
        -h, --help       Show help",
        "uri": "cli://test/help",
      }
    `);

    const cmdHelp = await handler({
      jsonrpc: "2.0",
      id: 2,
      method: "resources/read",
      params: { uri: "cli://test/commands/db/migrate" },
    });

    expect((cmdHelp?.result as any).contents[0]).toMatchInlineSnapshot(`
      {
        "mimeType": "text/plain",
        "text": "test db migrate v1.0.0
      Run database migrations

      USAGE
        test db migrate [options]

      OPTIONS
            --force      Skip prompt

      GLOBAL OPTIONS
        -q, --quiet      Suppress non-error output
        -v, --verbose    Enable verbose debug logging
        -h, --help       Show help",
        "uri": "cli://test/commands/db/migrate",
      }
    `);
  });

  it("serves newline-delimited JSON-RPC over stdio when invoked as 'mcp' command", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (chunk) => chunks.push(chunk.toString("utf8")));

    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [
        mcp({ input, output }),
        command("greet <name>", {
          description: "Greet someone",
          run(ctx) {
            ctx.terminal.stdout(`Hello, ${ctx.args.name}!`);
          },
        }),
      ],
    });

    const runPromise = app.run(["mcp"], { terminal });

    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`,
    );
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "greet", arguments: { name: "MCP" } } })}\n`,
    );
    input.end();

    const res = await runPromise;

    expect(res.ok).toBeTruthy();
    expect(terminal.stdoutText()).toBe("");

    const responses = chunks
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(responses).toHaveLength(2);
    expect(responses[0]).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(responses[1].result.content[0].text).toBe("Hello, MCP!");
  });

  it("handles dash-prefixed positional args safely, exports combinator constraints, and rejects duplicate MCP tool names", async () => {
    const app = createTestCli({
      commands: [
        mcp(),
        command("echo <text>", {
          flags: { prefix: { type: String } },
          run(ctx) {
            ctx.terminal.stdout(
              ctx.flags.prefix
                ? `${ctx.flags.prefix}:${ctx.args.text}`
                : ctx.args.text,
            );
          },
        }),
      ],
    });

    const handler = createMcpHandler({
      model: app.buildModel(),
      invoke: (input, opts) => app.invoke(input, opts),
    });

    const res = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "echo",
        arguments: { prefix: "-v", text: "--not-a-flag" },
      },
    });

    expect((res?.result as any).content[0].text).toBe("-v:--not-a-flag");
    expect((res?.result as any).isError).toBeUndefined();

    const dupCli = createTestCli({
      commands: [
        command("db migrate", { run() {} }),
        command("db_migrate", { run() {} }),
      ],
    });

    const rulesCli = createTestCli({
      commands: [
        command("serve", {
          flags: [
            exclusive({ json: Boolean }, { yaml: Boolean }),
            together({ tlsKey: String, tlsCert: String }),
            oneOf({ token: String }, { tokenFile: String }),
          ],
          run() {},
        }),
      ],
    });
    const [serveTool] = listMcpTools(rulesCli.buildModel());

    expect(serveTool.inputSchema.dependentRequired).toEqual({
      tlsKey: ["tlsCert"],
      tlsCert: ["tlsKey"],
    });
    expect(serveTool.inputSchema.allOf).toEqual([
      { not: { required: ["json", "yaml"] } },
      { anyOf: [{ required: ["token"] }, { required: ["tokenFile"] }] },
      { not: { required: ["token", "tokenFile"] } },
    ]);

    expect(() => listMcpTools(dupCli.buildModel())).toThrow(
      "Duplicate MCP tool name: 'db_migrate'",
    );
  });

  it("exports scoped middleware flags, constraints, and array bounds (uniqueItems/minItems/maxItems) into MCP schemas", () => {
    const adminAuth = middleware({
      flags: oneOf(
        { token: { type: String, description: "API token" } },
        { tokenFile: { type: String, description: "Token file" } },
      ),
    });

    const node = command("node", {
      description: "Manage nodes",
      commands: [
        command("order <ids...>", {
          description: "Order nodes",
          args: {
            ids: { unique: true, minItems: 1, maxItems: 10 },
          },
          flags: {
            tags: {
              type: String,
              multiple: true,
              unique: true,
              minItems: 1,
              maxItems: 5,
            },
          },
          run() {},
        }),
      ],
    });

    const serve = command("serve", {
      description: "Start server",
      flags: { db: String },
      run() {},
    });

    const app = createTestCli({
      commands: [
        mcp(),
        group("Admin", use([adminAuth], [node])),
        group("Server", [serve]),
      ],
    });

    const tools = listMcpTools(app.buildModel());
    const orderTool = tools.find((t) => t.name === "node_order")!;
    const serveTool = tools.find((t) => t.name === "serve")!;

    expect(orderTool.inputSchema.properties.ids).toMatchObject({
      type: "array",
      items: { type: "string" },
      uniqueItems: true,
      minItems: 1,
      maxItems: 10,
    });
    expect(orderTool.inputSchema.properties.tags).toMatchObject({
      type: "array",
      items: { type: "string" },
      uniqueItems: true,
      minItems: 1,
      maxItems: 5,
    });
    expect(orderTool.inputSchema.properties.token).toBeDefined();
    expect(orderTool.inputSchema.properties.db).toBeUndefined();
    expect(orderTool.inputSchema.allOf).toBeDefined();

    expect(serveTool.inputSchema.properties.db).toBeDefined();
    expect(serveTool.inputSchema.properties.token).toBeUndefined();
    expect(serveTool.inputSchema.allOf).toBeUndefined();
  });

  it("handles optional positional dependencies, arg/flag collisions, implicitValue flags, and ctx.exit()", async () => {
    const app = createTestCli({
      commands: [
        mcp(),
        command("deploy [env] [region] [zone]", {
          run(ctx) {
            ctx.terminal.stdout(
              `env=${ctx.args.env ?? "-"} region=${ctx.args.region ?? "-"} zone=${ctx.args.zone ?? "-"}`,
            );
          },
        }),
        command("copy [target]", {
          flags: {
            target: { type: String, description: "Target flag" },
            inspect: {
              type: Number,
              implicitValue: 9229,
              description: "Enable inspector",
            },
          },
          run(ctx) {
            ctx.terminal.stdout(
              `arg=${ctx.args.target ?? "-"} flag=${ctx.flags.target ?? "-"} inspect=${ctx.flags.inspect ?? "-"}`,
            );
          },
        }),
        command("check", {
          run(ctx) {
            ctx.log.warn("needs formatting");
            ctx.exit(1);
          },
        }),
      ],
    });

    const tools = listMcpTools(app.buildModel());
    const deployTool = tools.find((t) => t.name === "deploy")!;
    const copyTool = tools.find((t) => t.name === "copy")!;

    expect(deployTool.inputSchema.dependentRequired).toEqual({
      region: ["env"],
      zone: ["env", "region"],
    });
    expect(copyTool.inputSchema.properties.target).toEqual({ type: "string" });
    expect(copyTool.inputSchema.properties.flag_target).toEqual({
      type: "string",
      description: "Target flag",
    });
    expect(copyTool.inputSchema.properties.inspect).toEqual({
      anyOf: [{ type: "boolean" }, { type: "number" }],
      description: "Enable inspector",
    });

    const handler = createMcpHandler({
      model: app.buildModel(),
      invoke: (input, opts) => app.invoke(input, opts),
    });

    const skippedRes = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "deploy", arguments: { region: "eu-west-1" } },
    });

    expect(skippedRes?.error).toEqual({
      code: -32_602,
      message:
        "Cannot provide positional argument 'region' without preceding argument 'env'",
    });

    const implicitTrueRes = await handler({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "copy",
        arguments: { flag_target: "dist", inspect: true },
      },
    });

    expect((implicitTrueRes?.result as any).content[0].text).toBe(
      "arg=- flag=dist inspect=9229",
    );

    const implicitFalseRes = await handler({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "copy",
        arguments: { target: "src", inspect: false },
      },
    });

    expect((implicitFalseRes?.result as any).content[0].text).toBe(
      "arg=src flag=- inspect=-",
    );

    const implicitNumRes = await handler({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "copy",
        arguments: { inspect: 9230 },
      },
    });

    expect((implicitNumRes?.result as any).content[0].text).toBe(
      "arg=- flag=- inspect=9230",
    );

    const exitRes = await handler({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "check", arguments: {} },
    });

    expect(exitRes?.result).toEqual({
      content: [{ type: "text", text: " warn needs formatting" }],
      isError: true,
    });
  });

  it("executes via invoke() without argv ambiguities: -- specs, runnable parents, counters, and object Standard Schemas", async () => {
    const objectSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "mock-zod",
        validate: (v: unknown) =>
          typeof v === "object" && v !== null && !Array.isArray(v)
            ? { value: v as { host: string; port: number } }
            : { issues: [{ message: "expected object" }] },
        jsonSchema: {
          input: () => ({
            type: "object",
            properties: {
              host: { type: "string" },
              port: { type: "integer" },
            },
            required: ["host", "port"],
          }),
        },
      },
    };

    const app = createTestCli({
      commands: [
        mcp(),
        command("release <channel> -- [extra...]", {
          flags: { dryRun: Boolean },
          run(ctx) {
            ctx.terminal.stdout(
              `channel=${ctx.args.channel} dry=${ctx.flags.dryRun} extra=${ctx.args.extra.join(",")}`,
            );
          },
        }),
        command("exec <cmd> --", {
          run(ctx) {
            ctx.terminal.stdout(`cmd=${ctx.args.cmd}`);
          },
        }),
        command("db [action]", {
          commands: [
            command("migrate", {
              aliases: ["m"],
              run(ctx) {
                ctx.terminal.stdout("child:migrate");
              },
            }),
          ],
          run(ctx) {
            ctx.terminal.stdout(`parent:${ctx.args.action ?? "-"}`);
          },
        }),
        command("log", {
          flags: atLeastOne({
            verbose: { type: Types.Counter, env: "LOG_VERBOSE" },
            quietMode: Boolean,
          }),
          run(ctx) {
            ctx.terminal.stdout(`verbose=${ctx.flags.verbose}`);
          },
        }),
        command("configure", {
          flags: {
            target: { type: objectSchema, required: true },
          },
          run(ctx) {
            ctx.terminal.stdout(JSON.stringify(ctx.flags.target));
          },
        }),
      ],
    });

    const handler = createMcpHandler({
      model: app.buildModel(),
      invoke: (input, opts) => app.invoke(input, opts),
      env: { LOG_VERBOSE: "3" },
    });

    const dashHelpRes = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "release",
        arguments: { channel: "--help", extra: ["--force"] },
      },
    });

    expect((dashHelpRes?.result as any).content[0].text).toBe(
      "channel=--help dry=false extra=--force",
    );
    expect((dashHelpRes?.result as any).isError).toBeUndefined();

    const dashPassthroughRes = await handler({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "exec", arguments: { cmd: "-foo" } },
    });

    expect((dashPassthroughRes?.result as any).content[0].text).toBe(
      "cmd=-foo",
    );

    const parentMigrateRes = await handler({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "db", arguments: { action: "migrate" } },
    });

    expect((parentMigrateRes?.result as any).content[0].text).toBe(
      "parent:migrate",
    );

    const parentAliasRes = await handler({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "db", arguments: { action: "m" } },
    });

    expect((parentAliasRes?.result as any).content[0].text).toBe("parent:m");

    const zeroCounterRes = await handler({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "log", arguments: { verbose: 0 } },
    });

    expect((zeroCounterRes?.result as any).content[0].text).toBe("verbose=0");
    expect((zeroCounterRes?.result as any).isError).toBeUndefined();

    const largeCounterRes = await handler({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "log", arguments: { verbose: 1_000_000_000 } },
    });

    expect((largeCounterRes?.result as any).content[0].text).toBe(
      "verbose=1000000000",
    );

    for (const badCount of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "2",
      true,
    ]) {
      const badRes = await handler({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "log", arguments: { verbose: badCount } },
      });

      expect(badRes?.error?.code).toBe(-32_602);
    }

    const objRes = await handler({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "configure",
        arguments: { target: { host: "db.local", port: 5432 } },
      },
    });

    expect((objRes?.result as any).content[0].text).toBe(
      JSON.stringify({ host: "db.local", port: 5432 }),
    );
  });

  it("starts mcp() server cleanly when CLI has global required flags or constraints", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (chunk) => chunks.push(chunk.toString("utf8")));

    const app = createTestCli({
      flags: {
        apiKey: { type: String, required: true, description: "API key" },
      },
      commands: [
        mcp({ input, output }),
        command("whoami", {
          run(ctx) {
            ctx.terminal.stdout(
              `key=${String((ctx.flags as Record<string, unknown>).apiKey)}`,
            );
          },
        }),
      ],
    });

    const runPromise = app.run(["mcp"], { terminal: createMemoryTerminal() });

    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "whoami", arguments: { apiKey: "secret-123" } },
      })}\n`,
    );
    input.end();

    const res = await runPromise;

    expect(res.ok).toBeTruthy();

    const [rpcRes] = chunks
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(rpcRes.result.content[0].text).toBe("key=secret-123");
  });

  it("enforces strict argument validation, additionalProperties: false, and null-prototype safety", async () => {
    const app = createTestCli({
      commands: [
        command("deploy <env> [files...]", {
          flags: {
            dryRun: Boolean,
            port: Types.Integer({ min: 1, max: 65_535 }),
            tags: { type: String, multiple: true },
            toString: String,
          },
          run(ctx) {
            ctx.terminal.stdout(
              `env=${ctx.args.env} toString=${ctx.flags.toString ?? "-"}`,
            );
          },
        }),
        command("proto [constructor]", {
          run(ctx) {
            ctx.terminal.stdout(`ctor=${ctx.args.constructor ?? "-"}`);
          },
        }),
      ],
    });

    const tools = listMcpTools(app.buildModel());
    const deployTool = tools.find((t) => t.name === "deploy")!;

    expect(
      Object.hasOwn(deployTool.inputSchema.properties, "toString"),
    ).toBeTruthy();
    expect(
      Object.hasOwn(deployTool.inputSchema.properties, "flag_toString"),
    ).toBeFalsy();

    const handler = createMcpHandler({
      model: app.buildModel(),
      invoke: (input, opts) => app.invoke(input, opts),
    });

    for (const badArgs of ["bad", 42, true, null, []]) {
      const res = await handler({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "deploy", arguments: badArgs },
      });

      expect(res?.error?.code).toBe(-32_602);
    }

    const unknownKeyRes = await handler({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "deploy", arguments: { env: "prod", dry_run: true } },
    });

    expect(unknownKeyRes?.error).toEqual({
      code: -32_602,
      message: "Unknown argument: 'dry_run'",
    });

    const protoKeyRes = await handler({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "deploy",
        arguments: JSON.parse('{"env":"prod","__proto__":{"polluted":true}}'),
      },
    });

    expect(protoKeyRes?.error).toEqual({
      code: -32_602,
      message: "Unknown argument: '__proto__'",
    });

    for (const badInput of [
      { env: "prod", dryRun: "true" },
      { env: "prod", tags: "v1" },
      { env: "prod", files: "single.txt" },
    ]) {
      const res = await handler({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "deploy", arguments: badInput },
      });

      expect(res?.error?.code).toBe(-32_602);
    }

    for (const domainBadInput of [
      { env: "prod", tags: [123] },
      { env: "prod", port: 3.5 },
      { env: 123 },
      { env: "prod", files: [1] },
    ]) {
      const res = await handler({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "deploy", arguments: domainBadInput },
      });

      expect((res?.result as any).isError).toBeTruthy();
    }

    const cleanRes = await handler({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "deploy", arguments: { env: "prod" } },
    });

    expect((cleanRes?.result as any).content[0].text).toBe(
      "env=prod toString=-",
    );

    const ctorRes = await handler({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "proto", arguments: {} },
    });

    expect((ctorRes?.result as any).content[0].text).toBe("ctor=-");
  });

  it("conforms to JSON-RPC 2.0 and MCP 2025-03-26: async error catching, id/params validation, version negotiation, -32002, and ANSI stripping", async () => {
    const app = createTestCli({
      notes: () => {
        throw new Error("notes explosion");
      },
      onError() {
        throw new Error("onError crash");
      },
      commands: [
        command("boom", {
          run() {
            throw new Error("boom failure");
          },
        }),
        command("ok", {
          run(ctx) {
            ctx.terminal.stdout("\x1B[31mcolored\x1B[0m output");
          },
        }),
      ],
    });

    const handler = createMcpHandler({
      model: app.buildModel(),
      invoke: (input, opts) => app.invoke(input, opts),
    });

    const boomRes = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "boom", arguments: {} },
    });

    expect(boomRes).toEqual({
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32_603, message: "onError crash" },
    });

    const notesRes = await handler({
      jsonrpc: "2.0",
      id: 2,
      method: "resources/read",
      params: { uri: "cli://test/help" },
    });

    expect(notesRes).toEqual({
      jsonrpc: "2.0",
      id: 2,
      error: { code: -32_603, message: "notes explosion" },
    });

    const ansiRes = await handler({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "ok", arguments: {} },
    });

    expect((ansiRes?.result as any).content[0].text).toBe("colored output");

    const initRes = await handler({
      jsonrpc: "2.0",
      id: 4,
      method: "initialize",
      params: { protocolVersion: "9999-01-01" },
    });

    expect((initRes?.result as any).protocolVersion).toBe(MCP_PROTOCOL_VERSION);

    const missingRes = await handler({
      jsonrpc: "2.0",
      id: 5,
      method: "resources/read",
      params: { uri: "cli://test/commands/missing" },
    });

    expect(missingRes?.error?.code).toBe(-32_002);

    const notifWithId = await handler({
      jsonrpc: "2.0",
      id: 6,
      method: "notifications/initialized",
    });

    expect(notifWithId).toEqual({
      jsonrpc: "2.0",
      id: 6,
      error: {
        code: -32_601,
        message: "Method not found: 'notifications/initialized'",
      },
    });

    const nullIdPing = await handler({
      jsonrpc: "2.0",
      id: null,
      method: "ping",
    });

    expect(nullIdPing).toEqual({ jsonrpc: "2.0", id: null, result: {} });

    await expect(
      handler({ jsonrpc: "2.0", id: {} as any, method: "ping" }),
    ).resolves.toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32_600, message: "Invalid Request" },
    });
    await expect(
      handler({ jsonrpc: "2.0", id: true as any, method: "ping" }),
    ).resolves.toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32_600, message: "Invalid Request" },
    });
    await expect(
      handler({
        jsonrpc: "2.0",
        id: 7,
        method: "ping",
        params: "bad" as any,
      }),
    ).resolves.toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32_600, message: "Invalid Request" },
    });

    const input = new PassThrough();
    const output = new PassThrough();
    const lines: string[] = [];
    output.on("data", (chunk) => lines.push(chunk.toString("utf8")));

    const servePromise = serveMcpStdio(handler, input, output);
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: {}, method: "ping" })}\n`,
    );
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: "b",
        method: "tools/call",
        params: { name: "boom", arguments: {} },
      })}\n`,
    );
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: "c", method: "ping" })}\n`,
    );
    input.end();

    await servePromise;

    const parsedOut = lines
      .join("")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));

    expect(parsedOut).toEqual([
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32_600, message: "Invalid Request" },
      },
      {
        jsonrpc: "2.0",
        id: "b",
        error: { code: -32_603, message: "onError crash" },
      },
      { jsonrpc: "2.0", id: "c", result: {} },
    ]);
  });

  it("fixes JSON Schema constraints (optional oneOf branches, env fallbacks), $defs hoisting, throwing jsonSchema, root help filtering, and 64-char tool names", () => {
    const throwingSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "mock-zod",
        validate: (v: unknown) => ({ value: v }),
        jsonSchema: {
          input: () => {
            throw new Error("cannot represent z.date()");
          },
        },
      },
    };

    const defsSchemaA = {
      "~standard": {
        version: 1 as const,
        vendor: "mock-zod",
        validate: (v: unknown) => ({ value: v }),
        jsonSchema: {
          input: () => ({
            $schema: "https://json-schema.org/draft/2020-12/schema",
            $defs: {
              Entry: {
                type: "object",
                properties: { host: { type: "string" } },
              },
            },
            $ref: "#/$defs/Entry",
          }),
        },
      },
    };

    const defsSchemaB = {
      "~standard": {
        version: 1 as const,
        vendor: "mock-zod",
        validate: (v: unknown) => ({ value: v }),
        jsonSchema: {
          input: () => ({
            $defs: {
              PortSpec: {
                type: "object",
                properties: { port: { type: "integer" } },
              },
            },
            $ref: "#/$defs/PortSpec",
          }),
        },
      },
    };

    const app = createTestCli({
      meta: { mcp: { enabled: false } },
      commands: [
        command("connect", {
          flags: [
            oneOf({ host: String, port: Number }, { url: String }),
            oneOf(
              { token: { type: String, env: "API_TOKEN" } },
              { tokenFile: String },
            ),
            atLeastOne({
              region: { type: String, env: "AWS_REGION" },
              zone: String,
            }),
            {
              when: throwingSchema,
              primary: defsSchemaA,
              secondary: { type: defsSchemaB, multiple: true },
            },
          ],
          run() {},
        }),
      ],
    });

    const model = app.buildModel();
    const [connectTool] = listMcpTools(model);

    expect(connectTool.inputSchema.allOf).toEqual([
      {
        anyOf: [
          { anyOf: [{ required: ["host"] }, { required: ["port"] }] },
          { required: ["url"] },
        ],
      },
      { not: { required: ["host", "url"] } },
      { not: { required: ["port", "url"] } },
      { not: { required: ["token", "tokenFile"] } },
    ]);

    expect(connectTool.inputSchema.properties.when).toEqual({ type: "string" });

    expect(connectTool.inputSchema.properties.primary).toEqual({
      $ref: "#/$defs/Entry",
    });
    expect(connectTool.inputSchema.properties.secondary).toEqual({
      type: "array",
      items: { $ref: "#/$defs/PortSpec" },
    });
    expect(connectTool.inputSchema.$defs).toEqual({
      Entry: {
        type: "object",
        properties: { host: { type: "string" } },
      },
      PortSpec: {
        type: "object",
        properties: { port: { type: "integer" } },
      },
    });

    expect(listMcpResources(model).map((r) => r.uri)).toEqual([
      "cli://test/commands/connect",
    ]);

    const filterApp = createTestCli({
      commands: [command("ping", { run() {} })],
    });

    expect(
      listMcpResources(filterApp.buildModel(), {
        filter: (p) => p.length > 0,
      }).map((r) => r.uri),
    ).toEqual(["cli://test/commands/ping"]);

    const longPrefix = "a".repeat(64);
    const longSingle = createTestCli({
      commands: [command(`${longPrefix}_extra`, { run() {} })],
    });
    const [cappedTool] = listMcpTools(longSingle.buildModel());

    expect(cappedTool.name).toHaveLength(64);
    expect(cappedTool.name).toBe(longPrefix);

    const longCollision = createTestCli({
      commands: [
        command(`${longPrefix}_one`, { run() {} }),
        command(`${longPrefix}_two`, { run() {} }),
      ],
    });

    expect(() => listMcpTools(longCollision.buildModel())).toThrow(
      `Duplicate MCP tool name: '${longPrefix}'`,
    );
  });
});
