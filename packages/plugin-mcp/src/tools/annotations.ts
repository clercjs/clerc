import type { ToolAnnotations } from "@modelcontextprotocol/server";

import type { McpCommandMeta } from "../types";

export function toAnnotations(
  mcp: McpCommandMeta | undefined,
): ToolAnnotations | undefined {
  const result: ToolAnnotations = {
    ...(mcp?.readOnly !== undefined && { readOnlyHint: mcp.readOnly }),
    ...(mcp?.destructive !== undefined && { destructiveHint: mcp.destructive }),
    ...(mcp?.idempotent !== undefined && { idempotentHint: mcp.idempotent }),
    ...(mcp?.openWorld !== undefined && { openWorldHint: mcp.openWorld }),
  };

  return Object.keys(result).length > 0 ? result : undefined;
}
