import { stripVTControlCharacters } from "node:util";

import type { CallToolResult } from "@modelcontextprotocol/server";
import { McpServer } from "@modelcontextprotocol/server";
import type { CliModel } from "clerc";

import type { RunResult, Runner } from "./runners";
import type { McpTool } from "./tools";
import type { McpOptions } from "./types";

const DEFAULT_MAX_OUTPUT = 50_000;

const cleanText = (text: string): string =>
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
  const errors = cleanText(stderr);
  const status = signal
    ? `[killed by ${signal}]`
    : exitCode === 0
      ? ""
      : `[exit code ${exitCode}]`;
  const text = [cleanText(stdout), errors && `[stderr]\n${errors}`, status]
    .filter(Boolean)
    .join("\n\n");

  return {
    content: [
      { type: "text", text: truncate(text || "(no output)", maxOutput) },
    ],
    isError: exitCode !== 0,
  };
}

export async function createServer(
  model: CliModel,
  tools: readonly McpTool[],
  options: McpOptions,
  run: Runner,
): Promise<McpServer> {
  const instructions =
    typeof options.instructions === "function"
      ? options.instructions(model)
      : (options.instructions ?? (model.meta.description || undefined));
  const server = new McpServer(
    { name: model.meta.name, version: model.meta.version },
    { instructions },
  );
  const maxOutput = options.maxOutput ?? DEFAULT_MAX_OUTPUT;

  for (const {
    name,
    title,
    description,
    annotations,
    meta,
    inputSchema,
    toArgv,
  } of tools) {
    server.registerTool(
      name,
      { title, description, inputSchema, annotations, _meta: meta },
      async (input, ctx) =>
        toToolResult(await run(toArgv(input), ctx.mcpReq.signal), maxOutput),
    );
  }
  await options.setup?.(server, model);

  return server;
}
