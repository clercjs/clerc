import { PassThrough } from "node:stream";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  autocomplete,
  confirm,
  isCancel,
  multiselect,
  password,
  select,
  text,
} from "../src/prompts";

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

const delay = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

describe("@clerc/ui/prompts", () => {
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

  it("guards interactive prompts in non-TTY terminals unless custom streams are provided", async () => {
    const stdinDesc = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    const stdoutDesc = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
    Object.defineProperty(process.stdin, "isTTY", {
      value: false,
      configurable: true,
    });
    Object.defineProperty(process.stdout, "isTTY", {
      value: false,
      configurable: true,
    });

    try {
      await expect(text({ message: "Name?" })).rejects.toThrow(
        "Interactive prompts require a TTY terminal",
      );
      await expect(confirm({ message: "Continue?" })).rejects.toThrow(
        "Interactive prompts require a TTY terminal",
      );
      await expect(
        select({
          message: "Pick one",
          options: [{ value: "a", label: "A" }],
        }),
      ).rejects.toThrow("Interactive prompts require a TTY terminal");
    } finally {
      if (stdinDesc) {
        Object.defineProperty(process.stdin, "isTTY", stdinDesc);
      } else {
        delete (process.stdin as { isTTY?: boolean }).isTTY;
      }
      if (stdoutDesc) {
        Object.defineProperty(process.stdout, "isTTY", stdoutDesc);
      } else {
        delete (process.stdout as { isTTY?: boolean }).isTTY;
      }
    }
  });

  it("renders Clerc word labels and re-prompts inline on sync/async validation errors", async () => {
    const streams = createPromptStreams();
    const promise = text({
      message: "Server port",
      color: false,
      unicode: true,
      input: streams.input,
      output: streams.output,
      async validate(raw) {
        await delay(5);
        const n = Number(raw);

        return Number.isInteger(n) && n >= 1 && n <= 65_535
          ? undefined
          : "expected an integer between 1 and 65535";
      },
    });

    // Submit invalid value first
    streams.input.write("99999\r");
    await delay(40);
    // Erase 5 chars and enter valid port
    streams.input.write("\x158080\r");

    const answer = await promise;
    const rendered = streams.text();

    expect(answer).toBe("8080");
    expect(rendered).toContain("  ask Server port");
    expect(rendered).toContain("error Server port");
    expect(rendered).toContain("expected an integer between 1 and 65535");
    expect(rendered).toContain(" done Server port › 8080");
  });

  it("supports password masking, confirm, select, multiselect, autocomplete, and cancel", async () => {
    // password
    const pw = createPromptStreams();
    const pwPromise = password({
      message: "API token",
      color: false,
      unicode: true,
      input: pw.input,
      output: pw.output,
    });
    pw.input.write("secret\r");

    await expect(pwPromise).resolves.toBe("secret");
    expect(pw.text()).toContain(" done API token › ••••••");
    expect(pw.text()).not.toContain("secret");

    // confirm
    const cf = createPromptStreams();
    const cfPromise = confirm({
      message: "Proceed?",
      initialValue: true,
      color: false,
      unicode: true,
      input: cf.input,
      output: cf.output,
    });
    cf.input.write("\r");

    await expect(cfPromise).resolves.toBeTruthy();
    expect(cf.text()).toContain(" done Proceed? › Yes");

    // select with arrow-down
    const sel = createPromptStreams();
    const selPromise = select({
      message: "Target environment",
      options: [
        { value: "staging", label: "staging", hint: "us-east-1" },
        { value: "prod", label: "prod", hint: "multi-region" },
      ],
      color: false,
      unicode: true,
      input: sel.input,
      output: sel.output,
    });
    sel.input.write("\x1B[B\r");

    await expect(selPromise).resolves.toBe("prod");
    expect(sel.text()).toContain(" done Target environment › prod");

    // multiselect: toggle first, down, toggle second, enter
    const ms = createPromptStreams();
    const msPromise = multiselect({
      message: "Features",
      options: [
        { value: "ts", label: "TypeScript" },
        { value: "lint", label: "ESLint" },
      ],
      color: false,
      unicode: true,
      input: ms.input,
      output: ms.output,
    });
    ms.input.write(" \x1B[B \r");

    await expect(msPromise).resolves.toEqual(["ts", "lint"]);
    expect(ms.text()).toContain(" done Features › TypeScript, ESLint");

    // autocomplete: type filter and enter
    const ac = createPromptStreams();
    const acPromise = autocomplete({
      message: "Region",
      options: [
        { value: "us-east-1", label: "us-east-1" },
        { value: "eu-west-1", label: "eu-west-1" },
      ],
      color: false,
      unicode: true,
      input: ac.input,
      output: ac.output,
    });
    ac.input.write("eu\r");

    await expect(acPromise).resolves.toBe("eu-west-1");

    // cancel with Ctrl-C
    const cc = createPromptStreams();
    const ccPromise = text({
      message: "Cancel me",
      color: false,
      unicode: true,
      input: cc.input,
      output: cc.output,
    });
    cc.input.write("\x03");
    const cancelled = await ccPromise;

    expect(isCancel(cancelled)).toBeTruthy();
    expect(cc.text()).toContain(" warn Cancel me › cancelled");
  });
});
