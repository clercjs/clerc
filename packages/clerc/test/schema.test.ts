import { createMemoryTerminal, createTestBaseCli } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import type { StandardSchemaV1 } from "../src";
import {
  ClercError,
  ConstraintError,
  InvalidSchemaError,
  Types,
  ValidationError,
  atLeastOne,
  command,
  exclusive,
  group,
  middleware,
  oneOf,
  together,
} from "../src";

const createSyncSchema = <T>(
  validate: (
    input: unknown,
  ) => { value: T } | { issues: { message: string }[] },
): StandardSchemaV1<unknown, T> => ({
  "~standard": {
    version: 1,
    vendor: "test",
    validate,
  },
});

const createAsyncSchema = <T>(
  validate: (
    input: unknown,
  ) => Promise<{ value: T } | { issues: { message: string }[] }>,
): StandardSchemaV1<unknown, T> => ({
  "~standard": {
    version: 1,
    vendor: "test-async",
    validate,
  },
});

describe("Types and Standard Schema v1", () => {
  it("validates built-in Types.Enum, Integer, Number, String, Regex, Counter", async () => {
    let captured: any;
    const terminal = createMemoryTerminal();

    const app = createTestBaseCli({
      commands: [
        command("run <env>", {
          args: { env: Types.Enum("dev", "prod") },
          flags: {
            port: { type: Types.Integer({ min: 1, max: 65_535 }) },
            ratio: { type: Types.Number({ min: 0, max: 1 }) },
            token: { type: Types.String({ trim: true, nonEmpty: true }) },
            tag: { type: Types.Regex(/^v\d+$/g, "v<n>"), multiple: true },
            verbose: { type: Types.Counter, short: "v" },
            workers: { type: Types.Integer() },
          },
          run(ctx) {
            captured = { args: ctx.args, flags: ctx.flags };
          },
        }),
      ],
    });

    await app.run(
      [
        "run",
        "prod",
        "--port",
        "8080",
        "--ratio",
        "0.5",
        "--token",
        "  abc  ",
        "--tag",
        "v2",
        "--tag",
        "v3",
        "--workers",
        "4",
        "-vv",
      ],
      { terminal },
    );

    expect(captured).toEqual({
      args: { env: "prod" },
      flags: {
        port: 8080,
        ratio: 0.5,
        token: "abc",
        tag: ["v2", "v3"],
        workers: 4,
        verbose: 2,
      },
    });

    await expect(
      app.run(["run", "qa"], { terminal, throwOnError: true }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["run", "dev", "--port", "99999"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["run", "dev", "--workers", "1.5"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["run", "dev", "--workers", ""], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["run", "dev", "--port", "80.5"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["run", "dev", "--token", "   "], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    expect(() => Types.Enum()).toThrow(InvalidSchemaError);
    expect(() => Types.Integer({ min: 10, max: 5 })).toThrow(
      InvalidSchemaError,
    );
    expect(() => Types.Number({ min: 10, max: 5 })).toThrow(InvalidSchemaError);
    expect(() => Types.String({ minLength: 5, maxLength: 2 })).toThrow(
      InvalidSchemaError,
    );
  });

  it("supports sync and async Standard Schema v1 on flags and args", async () => {
    const emailSchema = createSyncSchema<string>((val) => {
      if (typeof val === "string" && val.includes("@")) {
        return { value: val.toLowerCase() };
      }

      return { issues: [{ message: "must be a valid email address" }] };
    });

    const asyncUpperSchema = createAsyncSchema<string>(async (val) => {
      if (typeof val === "string" && val.length >= 2) {
        return { value: val.toUpperCase() };
      }

      return { issues: [{ message: "must be at least 2 characters" }] };
    });

    let captured: any;
    const terminal = createMemoryTerminal();

    const app = createTestBaseCli({
      commands: [
        command("invite <code-id>", {
          args: { codeId: asyncUpperSchema },
          flags: {
            email: { type: emailSchema, required: true },
          },
          run(ctx) {
            captured = { args: ctx.args, flags: ctx.flags };
          },
        }),
      ],
    });

    await app.run(["invite", "ab", "--email", "Ray@Example.COM"], { terminal });

    expect(captured).toEqual({
      args: { codeId: "AB" },
      flags: { email: "ray@example.com" },
    });

    const res = await app.run(["invite", "ab", "--email", "invalid"], {
      terminal,
    });

    expect(res.ok).toBeFalsy();
    expect(res.exitCode).toBe(2);
    expect(res.error).toBeInstanceOf(ValidationError);
    expect((res.error as ValidationError).detail).toContain(
      "must be a valid email address",
    );
  });

  it("enforces array constraints (unique, minItems, maxItems) on multiple flags and variadic args", async () => {
    let captured: any;
    const terminal = createMemoryTerminal();
    const app = createTestBaseCli({
      commands: [
        command("order <ids...>", {
          args: {
            ids: { unique: true, minItems: 2, maxItems: 4 },
          },
          flags: {
            tags: {
              type: String,
              multiple: true,
              delimiter: ",",
              unique: true,
              minItems: 1,
              maxItems: 3,
            },
          },
          run(ctx) {
            captured = { args: ctx.args, flags: ctx.flags };
          },
        }),
      ],
    });

    await app.run(["order", "a", "b", "c"], { terminal });

    expect(captured).toEqual({
      args: { ids: ["a", "b", "c"] },
      flags: { tags: [] },
    });

    await app.run(["order", "a", "b", "--tags", "x,y"], { terminal });

    expect(captured.flags.tags).toEqual(["x", "y"]);

    await expect(
      app.run(["order", "a", "b", "a"], { terminal, throwOnError: true }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["order", "only-one"], { terminal, throwOnError: true }),
    ).rejects.toThrow(ValidationError);
    await expect(
      app.run(["order", "1", "2", "3", "4", "5"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.run(["order", "a", "b", "--tags", "x,x"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      app.run(["order", "a", "b", "--tags", "1,2,3,4"], {
        terminal,
        throwOnError: true,
      }),
    ).rejects.toThrow(ValidationError);

    const badFlagCli = createTestBaseCli({
      commands: [
        command("bad", {
          flags: { single: { type: String, unique: true } },
        }),
      ],
    });

    expect(() => badFlagCli.buildModel()).toThrow(InvalidSchemaError);

    const badArgCli = createTestBaseCli({
      commands: [
        command("bad <id>", {
          args: { id: { minItems: 1 } },
        }),
      ],
    });

    expect(() => badArgCli.buildModel()).toThrow(InvalidSchemaError);
  });

  it("supports group(title, constraint), auto env hints, and structured check failures", async () => {
    const terminal = createMemoryTerminal();

    const app = createTestBaseCli({
      help: true,
      commands: [
        command("edit", {
          flags: [
            oneOf(
              { token: { type: String, required: true, env: "API_TOKEN" } },
              {
                tokenFile: {
                  type: String,
                  required: true,
                  env: "API_TOKEN_FILE",
                },
              },
            ),
            group(
              "Monitor Fields",
              atLeastOne({
                name: String,
                url: String,
                statusMin: Types.Integer({ min: 100, max: 599 }),
                statusMax: Types.Integer({ min: 100, max: 599 }),
                body: String,
              }),
            ),
          ],
          check({ flags }) {
            if (
              flags.statusMin !== undefined &&
              flags.statusMax !== undefined &&
              flags.statusMax < flags.statusMin
            ) {
              return {
                message: "'--status-max' must be >= '--status-min'",
                detail: `got min=${flags.statusMin}, max=${flags.statusMax}`,
                hints: ["pass a status-max >= status-min"],
              };
            }
          },
          run() {},
        }),
      ],
    });

    const missingAuth = await app.run(["edit", "--name", "web"], { terminal });

    expect(missingAuth.ok).toBeFalsy();
    expect(missingAuth.error).toBeInstanceOf(ConstraintError);
    expect((missingAuth.error as ConstraintError).hints).toMatchInlineSnapshot(`
      [
        "you can also set API_TOKEN or API_TOKEN_FILE",
      ]
    `);

    const missingField = await app.run(["edit", "--token", "abc"], {
      terminal,
    });

    expect(missingField.ok).toBeFalsy();
    expect(missingField.error).toBeInstanceOf(ConstraintError);

    const badRange = await app.run(
      ["edit", "--token", "abc", "--status-min", "400", "--status-max", "200"],
      { terminal },
    );

    expect(badRange.ok).toBeFalsy();
    expect(badRange.error).toBeInstanceOf(ConstraintError);
    expect((badRange.error as ConstraintError).detail).toBe(
      "got min=400, max=200",
    );
    expect((badRange.error as ConstraintError).hints).toEqual([
      "pass a status-max >= status-min",
    ]);

    terminal.clear();
    await app.run(["edit", "--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "test edit v1.0.0

      USAGE
        test edit [options]

      OPTIONS
            --token <string>          [env: API_TOKEN] [one of: --token, --token-file]
            --token-file <string>     [env: API_TOKEN_FILE]
                                      [one of: --token, --token-file]

      MONITOR FIELDS  [at least one]
            --name <string>
            --url <string>
            --status-min <100..599>
            --status-max <100..599>
            --body <string>

      GLOBAL OPTIONS
        -h, --help                    Show help
      "
    `);
  });

  it("handles throwing jsonSchema.input(), rejects Infinity, safely stringifies BigInt/circular values, accepts empty constraint options, and detects cyclic middleware", async () => {
    const terminal = createMemoryTerminal();

    const throwingJsonSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "mock-zod",
        validate: () => ({ issues: [{ message: "invalid date" }] }),
        jsonSchema: {
          input() {
            throw new Error("Date cannot be represented in JSON Schema");
          },
        },
      },
    };

    const app = createTestBaseCli({
      commands: [
        command("check", {
          flags: [
            {
              at: throwingJsonSchema,
              rawNum: Number,
              boundedNum: Types.Number(),
            },
            oneOf({ alpha: Boolean }, { beta: Boolean }),
          ],
          run() {},
        }),
      ],
    });

    // Throwing jsonSchema.input() still reports ValidationError (exitCode 2)
    const schemaRes = await app.run(["check", "--at", "bad", "--alpha"], {
      terminal,
    });

    expect(schemaRes.ok).toBeFalsy();
    expect(schemaRes.exitCode).toBe(2);
    expect(schemaRes.error).toBeInstanceOf(ValidationError);

    // Number and Types.Number() reject Infinity / -Infinity
    for (const argv of [
      ["check", "--alpha", "--raw-num", "Infinity"],
      ["check", "--alpha", "--raw-num=-Infinity"],
      ["check", "--alpha", "--bounded-num", "Infinity"],
      ["check", "--alpha", "--bounded-num=-Infinity"],
    ]) {
      const res = await app.run(argv, { terminal });

      expect(res.ok).toBeFalsy();
      expect(res.error).toBeInstanceOf(ValidationError);
    }

    // ValidationError safely formats BigInt and circular objects and preserves explicit error .name
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const bigintErr = new ValidationError("--limit", 10n, [
      { message: "too small" },
    ]);
    const circErr = new ValidationError("--obj", circular, [
      { message: "bad object" },
    ]);

    expect(bigintErr.message).toBe("invalid value 10 for '--limit'");
    expect(bigintErr.name).toBe("ValidationError");
    expect(circErr.message).toBe("invalid value [object Object] for '--obj'");
    expect(new ClercError("x").name).toBe("ClercError");
    expect(new ConstraintError("x").name).toBe("ConstraintError");

    // Cyclic middleware graph throws InvalidSchemaError instead of stack overflow
    const mwA: any = middleware({ run: async (_c, next) => next() });
    const mwB = middleware({ use: [mwA] });
    mwA.use = [mwB];
    const cyclicCli = createTestBaseCli({
      use: [mwA],
      commands: [command("ok", { run() {} })],
    });

    expect(() => cyclicCli.buildModel()).toThrow(InvalidSchemaError);
  });

  it("supports variadic constraints with immutable .message() and .hints() chaining", async () => {
    const terminal = createMemoryTerminal();

    const baseOneOf = oneOf(
      { m1: Boolean },
      { m2: Boolean },
      { m3: Boolean },
      { m4: Boolean },
      { m5: Boolean },
    );
    const customOneOf = baseOneOf
      .message("pick a mode")
      .hints("pass --m1", "or --m5");

    expect(baseOneOf.options).toBeUndefined();
    expect(customOneOf.options).toEqual({
      message: "pick a mode",
      hints: ["pass --m1", "or --m5"],
    });

    const baseExclusive = exclusive({ json: Boolean }, { yaml: Boolean });
    const withHints = baseExclusive.hints("choose one format");
    const withBoth = withHints.message("formats conflict");

    expect(baseExclusive.options).toBeUndefined();
    expect(withHints.options).toEqual({ hints: ["choose one format"] });
    expect(withBoth.options).toEqual({
      message: "formats conflict",
      hints: ["choose one format"],
    });

    const app = createTestBaseCli({
      commands: [
        command("chain", {
          flags: [
            customOneOf,
            withBoth,
            together({ cert: String, key: String })
              .message("TLS needs cert and key")
              .hints("pass both --cert and --key"),
            atLeastOne({ host: String, socket: String })
              .hints("pass --host or --socket")
              .message("endpoint required"),
          ],
          run() {},
        }),
      ],
    });

    const missingOneOf = await app.run(["chain", "--host", "localhost"], {
      terminal,
    });

    expect(missingOneOf.ok).toBeFalsy();
    expect(missingOneOf.error).toBeInstanceOf(ConstraintError);
    expect((missingOneOf.error as ConstraintError).message).toBe("pick a mode");
    expect((missingOneOf.error as ConstraintError).hints).toEqual([
      "pass --m1",
      "or --m5",
    ]);

    const conflictFormat = await app.run(
      ["chain", "--m5", "--host", "localhost", "--json", "--yaml"],
      { terminal },
    );

    expect(conflictFormat.ok).toBeFalsy();
    expect((conflictFormat.error as ConstraintError).message).toBe(
      "formats conflict",
    );
    expect((conflictFormat.error as ConstraintError).hints).toEqual([
      "choose one format",
    ]);

    const missingPair = await app.run(
      ["chain", "--m1", "--host", "localhost", "--cert", "c.pem"],
      { terminal },
    );

    expect(missingPair.ok).toBeFalsy();
    expect((missingPair.error as ConstraintError).message).toBe(
      "TLS needs cert and key",
    );
    expect((missingPair.error as ConstraintError).hints).toEqual([
      "pass both --cert and --key",
    ]);

    const missingEndpoint = await app.run(["chain", "--m1"], { terminal });

    expect(missingEndpoint.ok).toBeFalsy();
    expect((missingEndpoint.error as ConstraintError).message).toBe(
      "endpoint required",
    );
    expect((missingEndpoint.error as ConstraintError).hints).toEqual([
      "pass --host or --socket",
    ]);

    const valid = await app.run(["chain", "--m5", "--socket", "/tmp/s"], {
      terminal,
    });

    expect(valid.ok).toBeTruthy();
  });
});
