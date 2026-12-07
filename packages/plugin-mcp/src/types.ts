import type {
  McpServer,
  StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import type { CliModel } from "clerc";

import type { Runner } from "./runners";

export interface McpCommandMeta {
  /**
   * Overrides the default visibility, which hides built-in and hidden commands.
   */
  readonly enabled?: boolean;
  readonly name?: string;
  readonly description?: string;
  readonly readOnly?: boolean;
  readonly destructive?: boolean;
  readonly idempotent?: boolean;
  readonly openWorld?: boolean;
  readonly meta?: Record<string, unknown>;
}

export type McpFieldSchema = StandardSchemaWithJSON | Record<string, unknown>;

export interface McpFieldMeta {
  readonly enabled?: boolean;
  readonly schema?: McpFieldSchema;
}

export interface McpOptions {
  readonly instructions?: string | ((model: CliModel) => string);
  /**
   * Commands to hide; a name also hides its subcommands.
   */
  readonly exclude?: readonly string[];
  readonly globalFlags?: boolean;
  /**
   * Runs each tool call in a child process by default; `"inline"` runs it in
   * the server process.
   */
  readonly execute?: "spawn" | "inline" | Runner;
  /**
   * Command that launches this CLI for `"spawn"`, defaults to the current
   * runtime and script.
   */
  readonly bin?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Maximum characters of command output returned to the client.
   */
  readonly maxOutput?: number;
  readonly setup?: (server: McpServer, model: CliModel) => void | Promise<void>;
}
