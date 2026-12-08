import type { ToolAnnotations } from "@modelcontextprotocol/server";
import type { CliModel } from "clerc";
import { getCommandFlags } from "clerc";

import type { CommandSchema } from "./schema";
import { buildCommandSchema } from "./schema";
import type { McpCommandMeta, McpOptions } from "./types";

export interface McpTool extends CommandSchema {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations?: ToolAnnotations;
  readonly meta?: Record<string, unknown>;
}

export interface ToolFilter {
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly readOnly?: boolean;
}

const TOOL_NAME_RE = /^[\w-]{1,128}$/;

function toAnnotations(
  mcpMeta: McpCommandMeta | undefined,
): ToolAnnotations | undefined {
  const result: ToolAnnotations = {
    ...(mcpMeta?.readOnly !== undefined && { readOnlyHint: mcpMeta.readOnly }),
    ...(mcpMeta?.destructive !== undefined && {
      destructiveHint: mcpMeta.destructive,
    }),
    ...(mcpMeta?.idempotent !== undefined && {
      idempotentHint: mcpMeta.idempotent,
    }),
    ...(mcpMeta?.openWorld !== undefined && {
      openWorldHint: mcpMeta.openWorld,
    }),
  };

  return Object.keys(result).length > 0 ? result : undefined;
}

const matchesPattern = (
  path: string,
  name: string,
  patterns: readonly string[],
): boolean =>
  patterns.some(
    (pattern) =>
      pattern === name || pattern === path || path.startsWith(`${pattern} `),
  );

function isSelected(
  path: string,
  name: string,
  mcpMeta: McpCommandMeta | undefined,
  { include = [], exclude = [], readOnly }: ToolFilter,
): boolean {
  if (include.length > 0 && !matchesPattern(path, name, include)) {
    return false;
  }
  if (readOnly && mcpMeta?.readOnly !== true) {
    return false;
  }

  return !matchesPattern(path, name, exclude);
}

export function createTools(
  model: CliModel,
  options: McpOptions,
  filter: ToolFilter = {},
): McpTool[] {
  const tools = new Map<string, McpTool>();

  for (const node of model.tree.walkCommands()) {
    const { command } = node;
    if (!command.run) {
      continue;
    }

    const path = node.fullPath.join(" ");
    const title = [model.meta.name, ...node.fullPath].join(" ");
    const mcpMeta = command.meta?.mcp;
    const name =
      mcpMeta?.name ?? (path || model.meta.name).replaceAll(/[^\w-]+/g, "_");
    const exposed =
      mcpMeta?.enabled ??
      (!command.hidden &&
        !command.builtin &&
        !matchesPattern(path, name, options.exclude ?? []));
    if (!exposed || !isSelected(path, name, mcpMeta, filter)) {
      continue;
    }
    if (!TOOL_NAME_RE.test(name)) {
      throw new Error(`Invalid MCP tool name "${name}" for command "${title}"`);
    }
    if (tools.has(name)) {
      throw new Error(
        `Duplicate MCP tool name "${name}", set mcp.name on one of the commands`,
      );
    }

    tools.set(name, {
      name,
      title,
      description: mcpMeta?.description ?? command.description ?? title,
      annotations: toAnnotations(mcpMeta),
      meta: mcpMeta?.meta,
      ...buildCommandSchema(
        model,
        node,
        options.globalFlags === false
          ? node.localFlags
          : getCommandFlags(model, node),
      ),
    });
  }

  return [...tools.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}
