import { PassThrough } from "node:stream";

import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import type { StandardSchemaV1 } from "clerc";
import { MissingRequiredFlagError, Types, command, middleware } from "clerc";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fallbackPrompts } from "../src";

function createPromptStreams() {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on("data", (chunk: Buffer | string) => {
    chunks.push(String(chunk));
  });

  return {
    input,
    output,
    text: () => chunks.join(""),
  };
}

const delay = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));

const asyncNonReservedName: StandardSchemaV1<string, string> = {
  "~standard": {
    version: 1,
    vendor: "test",
    async validate(raw) {
      await delay(5);
      if (typeof raw !== "string" || raw.trim() === "") {
        return { issues: [{ message: "name is required" }] };
      }
      if (raw === "admin") {
        return { issues: [{ message: "name 'admin' is reserved" }] };
      }

      return { value: raw };
    },
  },
};

describe("@clerc/plugin-prompts", () => {
  let prevTerm: string | undefined;

  beforeEach(() => {
    prevTerm = process.env.TERM;
    process.env.TERM = "xterm-256color";
  });

  afterEach(() => {
    if (prevTerm === undefined) {
      delete process.env.TERM;
    } else {
      process.env.TERM = prevTerm;
    }
  });

  it("prompts missing required args & flags and re-prompts inline on sync and async validation errors", async () => {
    const streams = createPromptStreams();
    let captured: any;

    const app = createTestCli({
      use: [
        fallbackPrompts({
          input: streams.input,
          output: streams.output,
        }),
      ],
      commands: [
        command("deploy <env>", {
          args: {
            env: {
              type: Types.Enum("staging", "prod"),
              description: "Target environment",
            },
          },
          flags: {
            port: {
              type: Types.Integer({ min: 1, max: 65_535 }),
              required: true,
              description: "Server port",
            },
            app: {
              type: asyncNonReservedName,
              required: true,
              description: "App name",
            },
            token: {
              type: String,
              required: true,
              description: "API token",
              meta: { prompt: { password: true } },
            },
          },
          run(ctx) {
            captured = { args: ctx.args, flags: ctx.flags };
          },
        }),
      ],
    });

    const terminal = createMemoryTerminal({ isTTY: true, isInputTTY: true });
    const runPromise = app.run(["deploy"], { terminal });

    // 1. select <env>: down arrow -> "prod" + Enter
    await delay();
    streams.input.write("\x1B[B\r");

    // 2. text --port: invalid "99999" -> inline error -> erase & type "8080"
    await delay();
    streams.input.write("99999\r");
    await delay(40);
    streams.input.write("\x158080\r");

    // 3. text --app (async schema): "admin" -> inline error -> erase & type "web"
    await delay(40);
    streams.input.write("admin\r");
    await delay(50);
    streams.input.write("\x15web\r");

    // 4. password --token: "tok-123" + Enter
    await delay(40);
    streams.input.write("tok-123\r");

    const res = await runPromise;
    const ui = streams.text();

    expect(res.ok).toBeTruthy();
    expect(captured).toEqual({
      args: { env: "prod" },
      flags: { port: 8080, app: "web", token: "tok-123" },
    });
    expect(ui).toContain("expected an integer between 1 and 65535");
    expect(ui).toContain("name 'admin' is reserved");
    expect(ui).not.toContain("tok-123");
  });

  it("skips prompts in CI/non-TTY or when meta.prompt is false, respects earlier resolve hooks, and exits 130 on cancel", async () => {
    const streams = createPromptStreams();
    let captured: any;

    const prefill = middleware({
      resolve() {
        return { flags: { region: "eu-west-1" } };
      },
    });

    const app = createTestCli({
      use: [
        prefill,
        fallbackPrompts({
          input: streams.input,
          output: streams.output,
        }),
      ],
      commands: [
        command("release", {
          flags: {
            region: { type: String, required: true },
            token: {
              type: String,
              required: true,
              meta: { prompt: false },
            },
          },
          run(ctx) {
            captured = ctx.flags;
          },
        }),
        command("login", {
          flags: {
            user: { type: String, required: true, description: "Username" },
          },
          run() {},
        }),
      ],
    });

    // CI skips prompts -> normal MissingRequiredFlagError
    const ciTerm = createMemoryTerminal({
      isTTY: true,
      isInputTTY: true,
      env: { CI: "true" },
    });

    await expect(
      app.run(["login"], { terminal: ciTerm, throwOnError: true }),
    ).rejects.toThrow(MissingRequiredFlagError);

    // Non-TTY skips prompts
    const pipeTerm = createMemoryTerminal({ isTTY: false, isInputTTY: false });

    await expect(
      app.run(["login"], { terminal: pipeTerm, throwOnError: true }),
    ).rejects.toThrow(MissingRequiredFlagError);

    // meta.prompt: false skips --token even in TTY (region was already filled by prefill)
    const ttyTerm = createMemoryTerminal({ isTTY: true, isInputTTY: true });

    await expect(
      app.run(["release"], { terminal: ttyTerm, throwOnError: true }),
    ).rejects.toThrow(MissingRequiredFlagError);

    // Passing --token succeeds with prefill providing --region (no prompt triggered)
    const okRes = await app.run(["release", "--token", "abc"], {
      terminal: ttyTerm,
    });

    expect(okRes.ok).toBeTruthy();
    expect(captured).toEqual({ region: "eu-west-1", token: "abc" });

    // Ctrl-C in prompt exits cleanly with code 130
    const loginPromise = app.run(["login"], { terminal: ttyTerm });
    await delay();
    streams.input.write("\x03");
    const cancelRes = await loginPromise;

    expect(cancelRes).toEqual({ ok: false, exitCode: 130 });
  });
});
