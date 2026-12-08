import { createMemoryTerminal } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import type { InvokeInput } from "../src";
import {
  ClercError,
  InvalidSchemaError,
  Types,
  UnknownCommandError,
  UnknownFlagError,
  ValidationError,
  cli,
  command,
  kebabCase,
  toArgv,
} from "../src";
import { IMPLICIT_FLAG_VALUE, createArgvParser } from "../src/parser";

describe("core argv parser & scanner", () => {
  it("parses long, short, bundled, =-attached, negated, and counter flags", () => {
    const parser = createArgvParser([
      { key: "verbose", kind: "counter", short: "v" },
      { key: "cache", kind: "boolean" },
      { key: "port", kind: "single", short: "p" },
      { key: "tags", kind: "array", short: "t" },
      { key: "all", kind: "boolean", short: "a" },
      { key: "dryRun", kind: "boolean", short: "n" },
    ]);

    const res = parser.parse([
      "--verbose",
      "prod",
      "-vv",
      "--no-cache",
      "-p=8080",
      "-at=v1",
      "-t",
      "v2",
      "--dry-run=1",
      "--",
      "--after",
    ]);

    expect(res.flags).toEqual({
      verbose: 3,
      cache: false,
      port: "8080",
      all: true,
      tags: ["v1", "v2"],
      dryRun: true,
    });
    expect(res.positionals).toEqual(["prod"]);
    expect(res.doubleDash).toEqual(["--after"]);
    expect(res.unknown).toEqual({});
    expect(res.missingValueFlags).toEqual([]);
    expect(res.invalidValues).toEqual([]);
  });

  it("reports missing flag values, invalid booleans, symmetric unknowns, and never eats --", () => {
    const parser = createArgvParser([
      { key: "config", kind: "single", short: "c" },
      { key: "flag", kind: "boolean" },
      { key: "eq", kind: "single" },
    ]);

    const res = parser.parse([
      "--eq=",
      "--flag=banana",
      "--unknown",
      "pos1",
      "--unknown2=val",
      "-u",
      "pos2",
      "-c",
      "--",
      "after-dd",
    ]);

    expect(res.flags).toEqual({ eq: "" });
    expect(res.missingValueFlags).toEqual(["config"]);
    expect(res.invalidValues).toEqual([
      {
        flag: "flag",
        value: "banana",
        message: "expected a boolean ('true' or 'false')",
      },
    ]);
    expect(res.unknown).toEqual({ unknown: true, unknown2: "val", u: true });
    expect(res.positionals).toEqual(["pos1", "pos2"]);
    expect(res.doubleDash).toEqual(["after-dd"]);
  });

  it("supports stopParsing presets, stateless predicates, and scan() command-tree skipping", () => {
    const wrapper = createArgvParser(
      [{ key: "quiet", kind: "boolean", short: "q" }],
      { stopParsing: "first-positional" },
    );

    const wrapRes = wrapper.parse([
      "-q",
      "git",
      "--status",
      "-s",
      "--",
      "file",
    ]);

    expect(wrapRes.flags).toEqual({ quiet: true });
    expect(wrapRes.positionals).toEqual([
      "git",
      "--status",
      "-s",
      "--",
      "file",
    ]);
    expect(wrapRes.hasDoubleDash).toBeFalsy();
    expect(wrapRes.stoppedEarly).toBeTruthy();

    const noPosRes = wrapper.parse(["-q"]);

    expect(noPosRes.flags).toEqual({ quiet: true });
    expect(noPosRes.positionals).toEqual([]);
    expect(noPosRes.stoppedEarly).toBeFalsy();

    const unknownStopper = createArgvParser(
      [
        { key: "quiet", kind: "boolean", short: "q" },
        { key: "port", kind: "single", short: "p" },
        { key: "config", kind: "single" },
      ],
      { stopParsing: "unknown-flag" },
    );

    const unknownLongRes = unknownStopper.parse([
      "--config",
      "a.ts",
      "--watch",
      "--port",
      "3000",
    ]);

    expect(unknownLongRes.flags).toEqual({ config: "a.ts" });
    expect(unknownLongRes.positionals).toEqual(["--watch", "--port", "3000"]);
    expect(unknownLongRes.unknown).toEqual({});
    expect(unknownLongRes.stoppedEarly).toBeTruthy();

    const unknownClusterRes = unknownStopper.parse([
      "-p8080",
      "-qx",
      "archive.tar",
    ]);

    expect(unknownClusterRes.flags).toEqual({ port: "8080" });
    expect(unknownClusterRes.positionals).toEqual(["-qx", "archive.tar"]);
    expect(unknownClusterRes.unknown).toEqual({});
    expect(unknownClusterRes.stoppedEarly).toBeTruthy();

    const secondPosStopper = createArgvParser(
      [{ key: "verbose", kind: "boolean", short: "v" }],
      {
        stopParsing: (token) =>
          token.kind === "positional" && token.positionalCount === 1,
      },
    );

    const run1 = secondPosStopper.parse([
      "prod",
      "--verbose",
      "app.ts",
      "--port",
      "3000",
    ]);
    const run2 = secondPosStopper.parse(["dev", "index.ts", "--watch"]);

    expect(run1.flags).toEqual({ verbose: true });
    expect(run1.positionals).toEqual(["prod", "app.ts", "--port", "3000"]);
    expect(run1.stoppedEarly).toBeTruthy();
    expect(run2.flags).toEqual({});
    expect(run2.positionals).toEqual(["dev", "index.ts", "--watch"]);
    expect(run2.stoppedEarly).toBeTruthy();

    const sentinelStopper = createArgvParser(
      [{ key: "stop", kind: "boolean" }],
      {
        stopParsing: (token) =>
          token.raw === ":::" ||
          (token.kind === "known-flag" && token.raw === "--stop"),
      },
    );

    expect(sentinelStopper.parse([":::", "--stop"]).positionals).toEqual([
      ":::",
      "--stop",
    ]);

    const knownStopRes = sentinelStopper.parse(["--stop", "--other"]);

    expect(knownStopRes.flags).toEqual({});
    expect(knownStopRes.positionals).toEqual(["--stop", "--other"]);
    expect(knownStopRes.stoppedEarly).toBeTruthy();

    const scanner = createArgvParser([
      { key: "verbose", kind: "counter", short: "v" },
      { key: "config", kind: "single", short: "c" },
    ]);
    const seen: [string, number][] = [];
    const { stoppedAt } = scanner.scan(
      ["-vv", "-capp.json", "--config", "a.ts", "db", "migrate", "up"],
      (token, idx) => {
        seen.push([token, idx]);

        return token !== "migrate";
      },
    );

    expect(seen).toEqual([
      ["db", 4],
      ["migrate", 5],
    ]);
    expect(stoppedAt).toBe(5);
    expect(scanner.scan(["-v", "--unknown", "cmd"], () => true).stoppedAt).toBe(
      1,
    );
    expect(scanner.scan(["-v", "--", "cmd"], () => true).stoppedAt).toBe(1);
  });

  it("rejects invalid flag names and duplicate short/alias conflicts", () => {
    expect(() => createArgvParser([{ key: "a", kind: "boolean" }])).toThrow(
      InvalidSchemaError,
    );
    expect(() =>
      createArgvParser([{ key: "bad=name", kind: "single" }]),
    ).toThrow(InvalidSchemaError);
    expect(() =>
      createArgvParser([
        { key: "port", kind: "single", short: "p" },
        { key: "path", kind: "single", short: "p" },
      ]),
    ).toThrow(InvalidSchemaError);
    expect(() =>
      createArgvParser([
        { key: "output", kind: "single", aliases: ["out"] },
        { key: "out", kind: "single" },
      ]),
    ).toThrow(InvalidSchemaError);
    expect(() =>
      createArgvParser([{ key: "output", kind: "single", aliases: ["o"] }]),
    ).toThrow(InvalidSchemaError);
  });

  it("supports flag aliases, optionalValue flags, and missingValueCandidates", () => {
    const parser = createArgvParser([
      {
        key: "output",
        kind: "single",
        short: "o",
        aliases: ["out", "outFile"],
      },
      { key: "color", kind: "boolean", aliases: ["colour"] },
      { key: "inspect", kind: "single", short: "I", optionalValue: true },
      { key: "pattern", kind: "single" },
    ]);

    const res = parser.parse([
      "--out-file",
      "dist.js",
      "--no-colour",
      "--inspect",
      "deploy",
      "--pattern",
      "-bar",
    ]);

    expect(res.flags).toEqual({
      output: "dist.js",
      color: false,
      inspect: IMPLICIT_FLAG_VALUE,
    });
    expect(res.positionals).toEqual(["deploy"]);
    expect(res.missingValueFlags).toEqual(["pattern"]);
    expect(res.missingValueCandidates).toEqual({ pattern: "-bar" });

    // Explicit value via = or short attached overrides implicit value
    expect(parser.parse(["--inspect=9230"]).flags.inspect).toBe("9230");
    expect(parser.parse(["-I=9231"]).flags.inspect).toBe("9231");
    expect(parser.parse(["-I9232"]).flags.inspect).toBe("9232");
    expect(parser.parse(["-I", "deploy"])).toMatchObject({
      flags: { inspect: IMPLICIT_FLAG_VALUE },
      positionals: ["deploy"],
    });

    // scan() recognizes aliases and does not greedily consume next token for optionalValue
    const seen: string[] = [];
    parser.scan(["--out", "a.js", "--inspect", "deploy"], (tok) => {
      seen.push(tok);

      return true;
    });

    expect(seen).toEqual(["deploy"]);

    // Non-letter long flags (e.g. --2fa, --123) parse as flags instead of positionals
    const digitFlagParser = createArgvParser([{ key: "2fa", kind: "boolean" }]);

    expect(digitFlagParser.parse(["--2fa", "--123", "arg1"])).toMatchObject({
      flags: { "2fa": true },
      unknown: { 123: true },
      positionals: ["arg1"],
    });
    expect(digitFlagParser.parse(["--no-2fa"]).flags["2fa"]).toBeFalsy();
  });

  it("protects prototype keys, parses counter/short = values, isolates invalid clusters, and supports punctuation/non-ASCII shorts", () => {
    const protoParser = createArgvParser([
      { key: "toString", kind: "single" },
      { key: "constructor", kind: "array" },
      { key: "valueOf", kind: "counter" },
    ]);

    const protoRes = protoParser.parse([
      "--__proto__",
      "--toString",
      "ok",
      "--constructor",
      "a",
      "--constructor",
      "b",
      "--valueOf",
      "--valueOf",
    ]);

    expect(protoRes.unknownFlags).toEqual(["--__proto__"]);
    expect(Object.hasOwn(protoRes.unknown, "__proto__")).toBeTruthy();
    expect(protoRes.flags.toString).toBe("ok");
    expect(protoRes.flags.constructor).toEqual(["a", "b"]);
    expect(protoRes.flags.valueOf).toBe(2);

    const counterParser = createArgvParser([
      { key: "verbose", kind: "counter", short: "v" },
      { key: "bool", kind: "boolean", short: "b" },
      { key: "foo", kind: "boolean", short: "f" },
      { key: "all", kind: "boolean", short: "a" },
      { key: "help", kind: "boolean", short: "h" },
      { key: "ask", kind: "boolean", short: "?" },
      { key: "accent", kind: "boolean", short: "é" },
    ]);

    expect(counterParser.parse(["--verbose=3"]).flags.verbose).toBe(3);
    expect(counterParser.parse(["-vv", "--verbose=false"]).flags.verbose).toBe(
      0,
    );
    expect(counterParser.parse(["-vv", "--verbose=0"]).flags.verbose).toBe(0);
    expect(counterParser.parse(["-v=2"]).flags.verbose).toBe(2);
    expect(counterParser.parse(["-vv=false"]).flags.verbose).toBe(0);
    expect(counterParser.parse(["--verbose=-1"]).invalidValues).toHaveLength(1);
    expect(counterParser.parse(["-b=false"])).toMatchObject({
      flags: { bool: false },
      unknown: {},
    });
    expect(counterParser.parse(["-b=bad"]).invalidValues).toHaveLength(1);

    // Invalid short cluster does not activate known short flags inside it
    const clusterRes = counterParser.parse(["-host"]);

    expect(clusterRes.flags.help).toBeUndefined();
    expect(clusterRes.unknownFlags).toEqual(["-host"]);

    // Non-ASCII and punctuation short flags work; short "-" is rejected
    expect(counterParser.parse(["-?", "-é"]).flags).toEqual({
      ask: true,
      accent: true,
    });
    expect(() =>
      createArgvParser([{ key: "dash", kind: "boolean", short: "-" }]),
    ).toThrow(InvalidSchemaError);

    // kebabCase never emits leading hyphens and raw unknown flag tokens are preserved
    expect(kebabCase("Verbose")).toBe("verbose");
    expect(kebabCase("V")).toBe("v");
    expect(kebabCase("HTTPS")).toBe("h-t-t-p-s");
    expect(kebabCase("apiURL")).toBe("api-u-r-l");
    expect(
      counterParser.parse(["--FOO", "---", "--=bar"]).unknownFlags,
    ).toEqual(["--FOO", "---", "--=bar"]);
  });

  it("formats parsed results bijectively across flag kinds, unknowns, doubleDash, and stopParsing", () => {
    const parser = createArgvParser([
      { key: "verbose", kind: "counter", short: "v" },
      { key: "cache", kind: "boolean" },
      { key: "strict", kind: "boolean", negatable: false },
      { key: "port", kind: "single", short: "p" },
      { key: "tags", kind: "array", short: "t" },
      { key: "inspect", kind: "single", short: "I", optionalValue: true },
    ]);

    const cases: readonly (readonly string[])[] = [
      [],
      [
        "--verbose",
        "prod",
        "-vv",
        "--no-cache",
        "-p=8080",
        "-t=v1",
        "-t",
        "v2",
      ],
      [
        "--strict=false",
        "--inspect",
        "--port=-1",
        "-",
        "-5",
        "--",
        "--after",
        "-v",
      ],
      ["--inspect=9230", "--port=--flag", "--port=", "--tags=-a", "--tags=k=v"],
      ["--verbose=0", "--unknown-flag=val", "--extra", "-u", "pos", "--"],
    ];

    for (const argv of cases) {
      const parsed = parser.parse(argv);
      const formatted = parser.format(parsed);
      const reparsed = parser.parse(formatted);

      expect(reparsed.flags).toEqual(parsed.flags);
      expect(reparsed.unknown).toEqual(parsed.unknown);
      expect(reparsed.positionals).toEqual(parsed.positionals);
      expect(reparsed.doubleDash).toEqual(parsed.doubleDash);
      expect(reparsed.hasDoubleDash).toBe(parsed.hasDoubleDash);
      expect(reparsed.stoppedEarly).toBe(parsed.stoppedEarly);
      expect(parser.format(reparsed)).toEqual(formatted);
    }

    expect(
      parser.format({
        flags: {
          verbose: 2,
          cache: true,
          strict: false,
          port: 8080,
          tags: ["a", "b"],
          inspect: IMPLICIT_FLAG_VALUE,
        },
        positionals: ["src", "-5"],
        doubleDash: ["--watch"],
      }),
    ).toEqual([
      "--verbose=2",
      "--cache",
      "--strict=false",
      "--port=8080",
      "--tags=a",
      "--tags=b",
      "--inspect",
      "src",
      "-5",
      "--",
      "--watch",
    ]);

    expect(parser.format({ flags: { tags: [] } })).toEqual([]);
    expect(parser.format({ hasDoubleDash: true })).toEqual(["--"]);

    // stopParsing round-trips
    const firstPos = createArgvParser(
      [{ key: "quiet", kind: "boolean", short: "q" }],
      { stopParsing: "first-positional" },
    );
    const firstParsed = firstPos.parse([
      "-q",
      "git",
      "--status",
      "-s",
      "--",
      "file",
    ]);
    const firstFormatted = firstPos.format(firstParsed);

    expect(firstFormatted).toEqual([
      "--quiet",
      "git",
      "--status",
      "-s",
      "--",
      "file",
    ]);
    expect(firstPos.parse(firstFormatted)).toMatchObject({
      flags: firstParsed.flags,
      positionals: firstParsed.positionals,
      doubleDash: [],
      hasDoubleDash: false,
      stoppedEarly: true,
    });

    const unknownStop = createArgvParser([{ key: "config", kind: "single" }], {
      stopParsing: "unknown-flag",
    });
    const unknownParsed = unknownStop.parse([
      "--config",
      "a.ts",
      "--watch",
      "--config",
      "b.ts",
    ]);
    const unknownFormatted = unknownStop.format(unknownParsed);

    expect(unknownFormatted).toEqual([
      "--config=a.ts",
      "--watch",
      "--config",
      "b.ts",
    ]);
    expect(unknownStop.parse(unknownFormatted)).toMatchObject({
      flags: unknownParsed.flags,
      positionals: unknownParsed.positionals,
      stoppedEarly: true,
    });

    const secondPos = createArgvParser([{ key: "verbose", kind: "boolean" }], {
      stopParsing: (token) =>
        token.kind === "positional" && token.positionalCount === 1,
    });
    const secondFormatted = secondPos.format({
      flags: { verbose: true },
      positionals: ["prod", "app.ts", "--port", "3000"],
    });

    expect(secondFormatted).toEqual([
      "--verbose",
      "prod",
      "app.ts",
      "--port",
      "3000",
    ]);
    expect(secondPos.parse(secondFormatted)).toMatchObject({
      flags: { verbose: true },
      positionals: ["prod", "app.ts", "--port", "3000"],
      stoppedEarly: true,
    });

    // Validation & ambiguity guards
    expect(() => parser.format({ flags: { nope: true } })).toThrow(
      UnknownFlagError,
    );
    expect(() => parser.format({ flags: { cache: "yes" } })).toThrow(
      ValidationError,
    );
    expect(() => parser.format({ flags: { verbose: -1 } })).toThrow(
      ValidationError,
    );
    expect(() => parser.format({ flags: { tags: "one" } })).toThrow(
      ValidationError,
    );
    expect(() =>
      parser.format({ flags: { port: IMPLICIT_FLAG_VALUE } }),
    ).toThrow(ValidationError);
    expect(() => parser.format({ positionals: ["--force"] })).toThrow(
      ClercError,
    );
    expect(() => parser.format({ positionals: ["--"] })).toThrow(ClercError);
    expect(() =>
      firstPos.format({ positionals: ["git", "--status"], doubleDash: ["x"] }),
    ).toThrow(ClercError);
    expect(() => unknownStop.format({ unknown: { foo: true } })).toThrow(
      ClercError,
    );
  });

  it("serializes structured InvokeInput via app.toArgv() and toArgv(model, input) with full run() bijection", async () => {
    const records: unknown[] = [];
    const app = cli("[first] [second]", {
      name: "demo",
      version: "1.0.0",
      flags: {
        verbose: { type: Types.Counter, short: "v" },
      },
      run(ctx) {
        records.push({
          path: ctx.commandPath,
          args: ctx.args,
          flags: ctx.flags,
          doubleDash: ctx.raw.doubleDash,
        });
      },
      commands: [
        command("remote add <name> [urls...]", {
          aliases: "ra",
          flags: {
            force: Boolean,
            depth: Number,
            tags: { type: String, multiple: true },
            dryRun: { type: Boolean, default: true },
            color: { type: String, implicitValue: "always" },
          },
          run(ctx) {
            records.push({
              path: ctx.commandPath,
              args: ctx.args,
              flags: ctx.flags,
              doubleDash: ctx.raw.doubleDash,
            });
          },
        }),
        command("run <script> -- [args...]", {
          run(ctx) {
            records.push({
              path: ctx.commandPath,
              args: ctx.args,
              flags: ctx.flags,
              doubleDash: ctx.raw.doubleDash,
            });
          },
        }),
        command("exec <cmd> --", {
          run(ctx) {
            records.push({
              path: ctx.commandPath,
              args: ctx.args,
              flags: ctx.flags,
              doubleDash: ctx.raw.doubleDash,
            });
          },
        }),
        command("wrap <cmd> [rest...]", {
          stopParsing: "first-positional",
          flags: { quiet: Boolean },
          run(ctx) {
            records.push({
              path: ctx.commandPath,
              args: ctx.args,
              flags: ctx.flags,
              doubleDash: ctx.raw.doubleDash,
            });
          },
        }),
        command("dev [args...]", {
          stopParsing: "unknown-flag",
          flags: { config: String },
          run(ctx) {
            records.push({
              path: ctx.commandPath,
              args: ctx.args,
              flags: ctx.flags,
              doubleDash: ctx.raw.doubleDash,
            });
          },
        }),
        command("build", { aliases: "b", run() {} }),
      ],
    });
    const model = app.buildModel();

    const roundTripCases: readonly InvokeInput[] = [
      {
        commandPath: ["remote", "add"],
        args: { name: "origin", urls: ["https://a", "https://b"] },
        flags: {
          verbose: 2,
          force: true,
          depth: -1,
          tags: ["x", "y"],
          dryRun: false,
          color: IMPLICIT_FLAG_VALUE,
        },
      },
      {
        commandPath: ["remote", "add"],
        args: { name: "-flag-like", urls: [] },
        flags: { color: "never" },
      },
      {
        commandPath: ["run"],
        args: { script: "build", args: ["--watch", "-v"] },
      },
      {
        commandPath: ["exec"],
        args: { cmd: "-" },
        doubleDash: ["--version", "-v"],
      },
      {
        commandPath: ["wrap"],
        args: { cmd: "git", rest: ["--status", "-s"] },
        flags: { quiet: true },
      },
      {
        commandPath: ["dev"],
        args: { args: ["--port", "3000", "--config", "inner"] },
        flags: { config: "outer.ts" },
      },
      {
        commandPath: ["dev"],
        args: { args: ["--config", "literal"] },
      },
      {
        commandPath: [],
        args: { first: "build", second: "extra" },
      },
      {
        commandPath: [],
        args: { first: "b" },
      },
      {
        commandPath: [],
        args: { first: "--force" },
      },
      {
        commandPath: [],
        args: { first: "-5" },
      },
    ];

    for (const input of roundTripCases) {
      const fromApp = app.toArgv(input);
      const fromModel = toArgv(model, input);

      expect(fromApp).toEqual(fromModel);

      records.length = 0;
      const runRes = await app.run(fromApp, {
        terminal: createMemoryTerminal(),
      });
      const invokeRes = await app.invoke(input, {
        terminal: createMemoryTerminal(),
      });

      expect(runRes.ok).toBeTruthy();
      expect(invokeRes.ok).toBeTruthy();
      expect(records[0]).toMatchObject({
        path: (records[1] as any).path,
        args: (records[1] as any).args,
        flags: (records[1] as any).flags,
      });
    }

    // Alias paths normalize to canonical fullPath and builtin flags work
    expect(
      app.toArgv({ commandPath: ["remote", "ra"], args: { name: "x" } }),
    ).toEqual(["remote", "add", "x"]);
    expect(app.toArgv({ commandPath: [], flags: { help: true } })).toEqual([
      "--help",
    ]);
    expect(app.toArgv({ commandPath: [], flags: { version: true } })).toEqual([
      "--version",
    ]);

    // Numeric short flag triggers separator on matching positional
    const numShortApp = cli("[val]", {
      flags: { level: { type: Boolean, short: "5" } },
      run() {},
    });

    expect(
      numShortApp.toArgv({ commandPath: [], args: { val: "-5" } }),
    ).toEqual(["--", "-5"]);

    // Error guards
    expect(() => app.toArgv({ commandPath: ["missing"] })).toThrow(
      UnknownCommandError,
    );
    expect(() =>
      app.toArgv({ commandPath: [], args: { unknown: "x" } }),
    ).toThrow(ValidationError);
    expect(() =>
      app.toArgv({ commandPath: [], args: { second: "x" } }),
    ).toThrow('"second" cannot be set without "first"');
    expect(() =>
      app.toArgv({ commandPath: ["run"], args: { script: "--force" } }),
    ).toThrow('"script" cannot start with "-"');
    expect(() =>
      app.toArgv({
        commandPath: ["run"],
        args: { script: "build", args: ["a"] },
        doubleDash: ["b"],
      }),
    ).toThrow(ClercError);
    expect(() =>
      app.toArgv({
        commandPath: ["remote", "add"],
        args: { name: "origin", urls: "not-array" },
      }),
    ).toThrow(ValidationError);

    const ddCollide = cli("[first] -- [rest...]", {
      commands: [command("build", { run() {} })],
      run() {},
    });

    expect(() =>
      ddCollide.toArgv({ commandPath: [], args: { first: "build" } }),
    ).toThrow("collides with a subcommand");
  });
});
