import { describe, expect, it } from "vitest";

import { InvalidSchemaError, kebabCase } from "../src";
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
});
