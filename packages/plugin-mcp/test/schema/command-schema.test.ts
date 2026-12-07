import type { Command } from "clerc";
import { Types, cli, command, getCommandFlags } from "clerc";
import { describe, expect, it } from "vitest";
import * as z from "zod";

import { inlineRunner } from "../../src/runners/inline";
import { commandSchema } from "../../src/schema/command-schema";

function schemaOf(item: Command) {
  const model = cli({ commands: [item] }).buildModel();
  const node = model.tree.findNode(item.name.split(" "))!;

  return commandSchema(node, getCommandFlags(model, node));
}

describe("input schema", () => {
  it("maps flag types", () => {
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

    expect(z.toJSONSchema(inputSchema)).toMatchObject({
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
  });

  it("maps parameters", () => {
    const { inputSchema } = schemaOf(
      command("copy <source> [dest] [sizes...]", {
        args: { sizes: { type: Number, description: "Sizes" } },
      }),
    );

    expect(z.toJSONSchema(inputSchema)).toMatchObject({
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
  });

  it("hides fields and applies schema overrides", () => {
    const schema = schemaOf(
      command("deploy <env> [region]", {
        args: { region: { meta: { mcp: { enabled: false } } } },
        flags: {
          token: { type: String, meta: { mcp: { enabled: false } } },
          debug: { type: Boolean, hidden: true },
          mode: {
            type: String,
            description: "Deploy mode",
            meta: { mcp: { schema: z.enum(["fast", "safe"]) } },
          },
        },
      }),
    );

    expect(z.toJSONSchema(schema.inputSchema).properties).toEqual({
      env: { type: "string" },
      mode: {
        type: "string",
        enum: ["fast", "safe"],
        description: "Deploy mode",
      },
    });
    expect(schema.toArgv({ env: "prod", mode: "safe" })).toEqual([
      "deploy",
      "--mode=safe",
      "prod",
    ]);
  });

  it("lets command flags override global flags", () => {
    const model = cli({
      flags: { verbose: Number, quiet: Boolean },
      commands: [
        command("lint", {
          flags: {
            verbose: { type: Boolean, description: "Command verbose" },
          },
        }),
      ],
    }).buildModel();
    const node = model.tree.findNode(["lint"])!;

    expect(
      z.toJSONSchema(
        commandSchema(node, getCommandFlags(model, node)).inputSchema,
      ).properties,
    ).toEqual({
      verbose: { type: "boolean", description: "Command verbose" },
      quiet: { type: "boolean" },
    });
  });

  it("adds a rest field for commands that stop parsing", () => {
    const { inputSchema, toArgv } = schemaOf(
      command("exec <command>", { stopParsing: "first-positional" }),
    );

    expect(z.toJSONSchema(inputSchema).properties).toHaveProperty("rest");
    expect(toArgv({ command: "node", rest: ["--version"] })).toEqual([
      "exec",
      "node",
      "--version",
    ]);
  });

  it("rejects conflicting field names without colliding with Object.prototype", () => {
    expect(() =>
      schemaOf(command("greet <name>", { flags: { name: String } })),
    ).toThrow('defines "name" more than once');

    const protoSchema = schemaOf(
      command("fmt", { flags: { toString: String } }),
    );

    expect(z.toJSONSchema(protoSchema.inputSchema).properties).toHaveProperty(
      "toString",
    );
  });

  it("falls back safely when Standard Schema jsonSchema.input() throws or default is BigInt", () => {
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

    expect(z.toJSONSchema(inputSchema).properties).toMatchObject({
      val: { type: "string" },
      size: { description: "Byte size (default: 10)" },
    });
  });
});

describe("argv", () => {
  it("serializes flags before positionals", () => {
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
  });

  it('places parameters defined after "--" behind it', () => {
    const { toArgv } = schemaOf(command("run <script> -- [args...]", {}));

    expect(toArgv({ script: "build", args: ["--watch", "-v"] })).toEqual([
      "run",
      "build",
      "--",
      "--watch",
      "-v",
    ]);
    expect(toArgv({ script: "build" })).toEqual(["run", "build"]);
    expect(() => toArgv({ script: "--force" })).toThrow(
      '"script" cannot start with "-"',
    );

    const rawDd = schemaOf(command("exec <cmd> --", {}));

    expect(() => rawDd.toArgv({ cmd: "-foo" })).toThrow(
      '"cmd" cannot start with "-"',
    );
  });

  it("protects positional values from command and flag parsing", async () => {
    const app = cli("[first] [second]", {
      name: "demo",
      commands: [command("build", { run: () => {} })],
      run: ({ args }) => console.log(JSON.stringify(args)),
    });
    const model = app.buildModel();
    const node = model.tree.root;
    const { toArgv } = commandSchema(node, getCommandFlags(model, node));
    const run = inlineRunner(app.run);
    const { signal } = new AbortController();

    expect(() => toArgv({ second: "x" })).toThrow(
      '"second" cannot be set without "first"',
    );

    for (const value of ["build", "-5", "--force"]) {
      expect(toArgv({ first: value })).toEqual(["--", value]);
      expect(
        JSON.parse((await run(toArgv({ first: value }), signal)).stdout),
      ).toMatchObject({ first: value });
    }
  });
});
