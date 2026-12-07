import type { McpCommandMeta, McpFieldMeta } from "./types";

declare module "clerc" {
  interface CommandCustomMeta {
    readonly mcp?: McpCommandMeta;
  }
  interface FlagCustomMeta {
    readonly mcp?: McpFieldMeta;
  }
  interface ArgCustomMeta {
    readonly mcp?: McpFieldMeta;
  }
}

export { mcp } from "./command/mcp";
export type { RunResult, Runner } from "./runners/runner";
export type { McpCommandMeta, McpFieldMeta, McpOptions } from "./types";
