import { stripVTControlCharacters } from "node:util";

import type { CallToolResult } from "@modelcontextprotocol/server";

import type { RunResult } from "../runners/runner";

const clean = (text: string): string =>
  stripVTControlCharacters(text).trimEnd();

function truncate(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const half = Math.floor(max / 2);

  return `${text.slice(0, half)}\n\n[... ${text.length - half * 2} characters truncated, narrow the command to see more ...]\n\n${text.slice(-half)}`;
}

export function toToolResult(
  { stdout, stderr, exitCode, signal }: RunResult,
  maxOutput: number,
): CallToolResult {
  const errors = clean(stderr);
  const status = signal
    ? `[killed by ${signal}]`
    : exitCode === 0
      ? ""
      : `[exit code ${exitCode}]`;
  const text = [clean(stdout), errors && `[stderr]\n${errors}`, status]
    .filter(Boolean)
    .join("\n\n");

  return {
    content: [
      { type: "text", text: truncate(text || "(no output)", maxOutput) },
    ],
    isError: exitCode !== 0,
  };
}
