import type { McpCommandMeta } from "../types";

export interface ToolFilter {
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly readOnly?: boolean;
}

export const matches = (
  path: string,
  name: string,
  patterns: readonly string[],
): boolean =>
  patterns.some(
    (pattern) =>
      pattern === name || pattern === path || path.startsWith(`${pattern} `),
  );

export function isSelected(
  path: string,
  name: string,
  mcp: McpCommandMeta | undefined,
  { include = [], exclude = [], readOnly }: ToolFilter,
): boolean {
  if (include.length > 0 && !matches(path, name, include)) {
    return false;
  }
  if (readOnly && mcp?.readOnly !== true) {
    return false;
  }

  return !matches(path, name, exclude);
}
