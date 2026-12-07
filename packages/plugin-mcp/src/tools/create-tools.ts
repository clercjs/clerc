import type { ToolAnnotations } from "@modelcontextprotocol/server";
import type { CliModel } from "clerc";
import { getCommandFlags } from "clerc";

import type { CommandSchema } from "../schema/command-schema";
import { commandSchema } from "../schema/command-schema";
import type { McpOptions } from "../types";
import { toAnnotations } from "./annotations";
import type { ToolFilter } from "./select";
import { isSelected, matches } from "./select";

export interface Tool extends CommandSchema {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations?: ToolAnnotations;
  readonly meta?: Record<string, unknown>;
}

const toolNamePattern = /^[\w-]{1,128}$/;

export function createTools(
  model: CliModel,
  options: McpOptions,
  filter: ToolFilter = {},
): Tool[] {
  const tools = new Map<string, Tool>();
  for (const node of model.tree.walkCommands()) {
    const { command } = node;
    if (!command.run) {
      continue;
    }
    const path = node.fullPath.join(" ");
    const title = [model.meta.name, ...node.fullPath].join(" ");
    const mcp = command.meta?.mcp;
    const name =
      mcp?.name ?? (path || model.meta.name).replaceAll(/[^\w-]+/g, "_");
    const exposed =
      mcp?.enabled ??
      (!command.hidden &&
        !command.builtin &&
        !matches(path, name, options.exclude ?? []));
    if (!exposed || !isSelected(path, name, mcp, filter)) {
      continue;
    }
    if (!toolNamePattern.test(name)) {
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
      description: mcp?.description ?? command.description ?? title,
      annotations: toAnnotations(mcp),
      meta: mcp?.meta,
      ...commandSchema(
        node,
        options.globalFlags === false
          ? node.localFlags
          : getCommandFlags(model, node),
      ),
    });
  }

  return [...tools.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}
