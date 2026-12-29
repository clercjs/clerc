import { spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";

import type { CallToolResult } from "@modelcontextprotocol/server";
import { McpServer } from "@modelcontextprotocol/server";
import type { CliModel } from "clerc";

import type { McpTool } from "./tools";
import type { McpOptions } from "./types";

const DEFAULT_MAX_OUTPUT = 50_000;

export interface CommandOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly signal?: NodeJS.Signals | null;
}

export type CommandExecutor = (
  argv: string[],
  signal: AbortSignal,
) => Promise<CommandOutput>;

export interface SpawnCommandOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export const spawnCommand = (
  [file, ...baseArgs]: readonly string[],
  argv: readonly string[],
  options: SpawnCommandOptions = {},
): Promise<CommandOutput> =>
  new Promise((resolve, reject) => {
    const child = spawn(file, [...baseArgs, ...argv], {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      env: {
        ...process.env,
        NO_COLOR: "1",
        FORCE_COLOR: "0",
        CLERC_MCP: "1",
        ...options.env,
      },
      signal: options.signal,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (exitCode, exitSignal) =>
      resolve({ stdout, stderr, exitCode, signal: exitSignal }),
    );
  });

const cleanText = (text: string): string =>
  stripVTControlCharacters(text).trimEnd();

function truncate(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const half = Math.floor(max / 2);
  const head = text.slice(0, half);
  const tail = text.slice(-half);
  const safeHead =
    (text.codePointAt(half - 1) ?? 0) > 0xffff ? head.slice(0, -1) : head;
  const safeTail =
    (text.codePointAt(text.length - half - 1) ?? 0) > 0xffff
      ? tail.slice(1)
      : tail;
  const omitted =
    text.length -
    half * 2 +
    head.length -
    safeHead.length +
    tail.length -
    safeTail.length;

  return `${safeHead}\n\n[... ${omitted} characters truncated, narrow the command to see more ...]\n\n${safeTail}`;
}

export function toToolResult(
  { stdout, stderr, exitCode, signal }: CommandOutput,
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
  execute: CommandExecutor,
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
        toToolResult(
          await execute(toArgv(input), ctx.mcpReq.signal),
          maxOutput,
        ),
    );
  }
  await options.setup?.(server, model);

  return server;
}
