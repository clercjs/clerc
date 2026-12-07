import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import type { CliModel, InvokeInput, RunOptions, RunResult } from "clerc";
import { createMemoryTerminal, createTheme, renderHelp } from "clerc";

import type {
  McpFilterOptions,
  McpToolDefinition,
  McpToolEntry,
} from "./schema";
import {
  buildToolEntries,
  buildToolInvokeInput,
  getMcpMeta,
  listExposedCommands,
} from "./schema";

export const MCP_PROTOCOL_VERSION = "2025-03-26";

export interface McpJsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown> | readonly unknown[];
}

export interface McpJsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface McpJsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: McpJsonRpcError;
}

export interface McpResourceDefinition {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: "text/plain";
}

interface ResourceEntry {
  readonly resource: McpResourceDefinition;
  readonly commandPath: readonly string[];
}

export interface CreateMcpHandlerOptions extends McpFilterOptions {
  readonly model: CliModel;
  readonly invoke: (
    input: InvokeInput,
    options?: RunOptions,
  ) => Promise<RunResult>;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: () => string;
  readonly serverName?: string;
  readonly resources?: boolean;
}

export type McpRequestHandler = (
  request: McpJsonRpcRequest,
) => Promise<McpJsonRpcResponse | null>;

const PLAIN_THEME = createTheme(false);

/* eslint-disable no-control-regex, regexp/no-obscure-range -- ANSI/VT escape sequences (ECMA-48) */
const ANSI_VT_RE =
  /\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B[PX^_][^\u001B]*\u001B\\|(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]|\u001B[ -/]*[0-~]/g;
/* eslint-enable no-control-regex, regexp/no-obscure-range */

const stripAnsi = (text: string): string => text.replace(ANSI_VT_RE, "");

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isValidRequestId = (value: unknown): value is string | number | null =>
  value === null ||
  typeof value === "string" ||
  (typeof value === "number" && Number.isFinite(value));

const isValidParams = (value: unknown): boolean =>
  value === undefined || isObjectRecord(value) || Array.isArray(value);

function validateJsonRpcRequest(
  value: unknown,
):
  | { readonly ok: true; readonly request: McpJsonRpcRequest }
  | { readonly ok: false; readonly id: string | number | null } {
  if (!isObjectRecord(value)) {
    return { ok: false, id: null };
  }

  const hasId = Object.hasOwn(value, "id") && value.id !== undefined;
  const validId = !hasId || isValidRequestId(value.id);
  const responseId =
    hasId && validId ? (value.id as string | number | null) : null;
  const rawParams = Object.hasOwn(value, "params") ? value.params : undefined;

  if (
    !validId ||
    value.jsonrpc !== "2.0" ||
    typeof value.method !== "string" ||
    !isValidParams(rawParams)
  ) {
    return { ok: false, id: responseId };
  }

  return { ok: true, request: value as unknown as McpJsonRpcRequest };
}

function buildResourceEntries(
  model: CliModel,
  options?: McpFilterOptions,
): readonly ResourceEntry[] {
  const cliName = model.meta.name;
  const prefix = `cli://${encodeURIComponent(cliName)}`;
  const entries: ResourceEntry[] = [];

  const rootMeta = getMcpMeta(model.tree.root.command?.meta);
  if (rootMeta?.enabled !== false && (!options?.filter || options.filter([]))) {
    entries.push({
      resource: {
        uri: `${prefix}/help`,
        name: `${cliName} help`,
        description:
          model.meta.description || `Overview and usage help for ${cliName}`,
        mimeType: "text/plain",
      },
      commandPath: [],
    });
  }

  for (const { node, command } of listExposedCommands(model, options)) {
    if (node.fullPath.length === 0) {
      continue;
    }

    const encodedPath = node.fullPath.map(encodeURIComponent).join("/");
    const label = `${cliName} ${node.fullPath.join(" ")}`;
    entries.push({
      resource: {
        uri: `${prefix}/commands/${encodedPath}`,
        name: `${label} help`,
        description: command.description ?? `Help documentation for '${label}'`,
        mimeType: "text/plain",
      },
      commandPath: node.fullPath,
    });
  }

  return entries;
}

export const listMcpTools = (
  model: CliModel,
  options?: McpFilterOptions,
): readonly McpToolDefinition[] =>
  buildToolEntries(model, options).map((entry) => entry.tool);

export const listMcpResources = (
  model: CliModel,
  options?: McpFilterOptions,
): readonly McpResourceDefinition[] =>
  buildResourceEntries(model, options).map((entry) => entry.resource);

const okResponse = (
  id: string | number | null,
  result: unknown,
): McpJsonRpcResponse => ({
  jsonrpc: "2.0",
  id,
  result,
});

const errorResponse = (
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): McpJsonRpcResponse => ({
  jsonrpc: "2.0",
  id,
  error: data === undefined ? { code, message } : { code, message, data },
});

async function handleToolsCall(
  id: string | number | null,
  params: McpJsonRpcRequest["params"],
  toolsByName: ReadonlyMap<string, McpToolEntry>,
  invoke: CreateMcpHandlerOptions["invoke"],
  env: CreateMcpHandlerOptions["env"],
  cwd: CreateMcpHandlerOptions["cwd"],
): Promise<McpJsonRpcResponse> {
  if (params !== undefined && !isObjectRecord(params)) {
    return errorResponse(id, -32_602, "Invalid params: expected an object");
  }

  const toolName =
    params && Object.hasOwn(params, "name") ? params.name : undefined;
  if (typeof toolName !== "string") {
    return errorResponse(id, -32_602, "Tool name is required");
  }

  const entry = toolsByName.get(toolName);
  if (!entry) {
    return errorResponse(id, -32_602, `Unknown tool: '${toolName}'`);
  }

  const hasRawArgs =
    params !== undefined &&
    Object.hasOwn(params, "arguments") &&
    params.arguments !== undefined;
  if (hasRawArgs && !isObjectRecord(params.arguments)) {
    return errorResponse(id, -32_602, "Tool arguments must be a JSON object");
  }
  const rawArgs = hasRawArgs
    ? (params.arguments as Record<string, unknown>)
    : {};

  let invokeInput: InvokeInput;
  try {
    invokeInput = buildToolInvokeInput(entry, rawArgs);
  } catch (error) {
    const message = Error.isError(error) ? error.message : String(error);

    return errorResponse(id, -32_602, message);
  }

  const terminal = createMemoryTerminal({
    color: false,
    isTTY: false,
    unicode: true,
    columns: 100,
    env,
    cwd: cwd?.(),
  });

  const result = await invoke(invokeInput, { terminal });
  const stdout = stripAnsi(terminal.stdoutText());
  const stderr = stripAnsi(terminal.stderrText());
  const text =
    [stdout, stderr].filter(Boolean).join("\n") ||
    (result.ok ? "OK" : `Command failed with exit code ${result.exitCode}`);

  return okResponse(id, {
    content: [{ type: "text", text }],
    ...(result.ok ? {} : { isError: true }),
  });
}

async function handleResourcesRead(
  id: string | number | null,
  params: McpJsonRpcRequest["params"],
  resourcesByUri: ReadonlyMap<string, ResourceEntry>,
  model: CliModel,
): Promise<McpJsonRpcResponse> {
  if (params !== undefined && !isObjectRecord(params)) {
    return errorResponse(id, -32_602, "Invalid params: expected an object");
  }

  const uri = params && Object.hasOwn(params, "uri") ? params.uri : undefined;
  if (typeof uri !== "string") {
    return errorResponse(id, -32_602, "Resource URI is required");
  }

  const entry = resourcesByUri.get(uri);
  if (!entry) {
    return errorResponse(id, -32_002, `Resource not found: '${uri}'`, { uri });
  }

  const node =
    entry.commandPath.length > 0
      ? model.tree.findNode(entry.commandPath)
      : model.tree.root;
  const text = await renderHelp(model, {
    node,
    theme: PLAIN_THEME,
    columns: 100,
  });

  return okResponse(id, {
    contents: [{ uri, mimeType: "text/plain", text }],
  });
}

export function createMcpHandler(
  options: CreateMcpHandlerOptions,
): McpRequestHandler {
  const {
    model,
    invoke,
    env,
    cwd,
    serverName = model.meta.name,
    mcpCommandName = "mcp",
    resources: enableResources = true,
    filter,
  } = options;

  const filterOpts = { mcpCommandName, filter };
  const toolEntries = buildToolEntries(model, filterOpts);
  const tools = toolEntries.map((e) => e.tool);
  const toolsByName = new Map(toolEntries.map((e) => [e.tool.name, e]));

  const resourceEntries = enableResources
    ? buildResourceEntries(model, filterOpts)
    : [];
  const resources = resourceEntries.map((e) => e.resource);
  const resourcesByUri = new Map(
    resourceEntries.map((e) => [e.resource.uri, e]),
  );

  return async (request) => {
    const validation = validateJsonRpcRequest(request);
    if (!validation.ok) {
      return errorResponse(validation.id, -32_600, "Invalid Request");
    }

    const req = validation.request;
    if (!Object.hasOwn(req, "id") || req.id === undefined) {
      return null;
    }

    const id = req.id;

    try {
      switch (req.method) {
        case "initialize": {
          if (req.params !== undefined && !isObjectRecord(req.params)) {
            return errorResponse(
              id,
              -32_602,
              "Invalid params: expected an object",
            );
          }

          return okResponse(id, {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: {},
              ...(enableResources ? { resources: {} } : {}),
            },
            serverInfo: {
              name: serverName,
              version: model.meta.version || "0.0.0",
            },
          });
        }

        case "ping": {
          return okResponse(id, {});
        }

        case "tools/list": {
          return okResponse(id, { tools });
        }

        case "tools/call": {
          return await handleToolsCall(
            id,
            req.params,
            toolsByName,
            invoke,
            env,
            cwd,
          );
        }

        case "resources/list": {
          return enableResources
            ? okResponse(id, {
                resources,
              })
            : errorResponse(id, -32_601, "Resources are disabled");
        }

        case "resources/read": {
          return enableResources
            ? await handleResourcesRead(id, req.params, resourcesByUri, model)
            : errorResponse(id, -32_601, "Resources are disabled");
        }

        default: {
          return errorResponse(
            id,
            -32_601,
            `Method not found: '${req.method}'`,
          );
        }
      }
    } catch (error) {
      const message = Error.isError(error) ? error.message : String(error);

      return errorResponse(id, -32_603, message);
    }
  };
}

export async function serveMcpStdio(
  handler: McpRequestHandler,
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<void> {
  const rl = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      output.write(
        `${JSON.stringify(errorResponse(null, -32_700, "Parse error"))}\n`,
      );

      continue;
    }

    const validation = validateJsonRpcRequest(parsed);
    if (!validation.ok) {
      output.write(
        `${JSON.stringify(errorResponse(validation.id, -32_600, "Invalid Request"))}\n`,
      );

      continue;
    }

    const response = await handler(validation.request);
    if (response !== null) {
      output.write(`${JSON.stringify(response)}\n`);
    }
  }
}
