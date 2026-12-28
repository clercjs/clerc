import type {
  JsonSchemaType,
  StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import { fromJsonSchema } from "@modelcontextprotocol/server";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import type { CliModel, CommandNode, FlagDescriptor } from "clerc";
import {
  IMPLICIT_FLAG_VALUE,
  isStandardSchema,
  readStandardJsonSchema,
  safeStringify,
  toArgv,
} from "clerc/tooling";

import type { McpFieldSchema } from "./types";

export type ToolInput = Record<string, unknown>;

type JsonSchema = Record<string, unknown>;

export interface CommandSchema {
  readonly inputSchema: StandardSchemaWithJSON<ToolInput, ToolInput>;
  readonly toArgv: (input: ToolInput) => string[];
}

const validator = new AjvJsonSchemaValidator();

function resolveFieldSchema(
  override: McpFieldSchema | undefined,
  fallback: () => JsonSchema,
  description: string,
): JsonSchema {
  let base: JsonSchema;
  if (override === undefined) {
    base = fallback();
  } else if ("~standard" in override) {
    base = isStandardSchema(override)
      ? readStandardJsonSchema(override)
      : { type: "string" };
  } else {
    const { $schema: _, ...rest } = override;
    base = rest;
  }

  return description && base.description === undefined
    ? { ...base, description }
    : base;
}

function buildFlagField(flag: FlagDescriptor): JsonSchema {
  const value = flag.default;
  const hasDefault = value !== undefined && typeof value !== "function";
  const description = [
    flag.description,
    hasDefault ? `(default: ${safeStringify(value)})` : undefined,
  ]
    .filter(Boolean)
    .join(" ");

  return resolveFieldSchema(
    flag.meta?.mcp?.schema,
    () => {
      const base = flag.toJsonSchema();

      return flag.implicitValue === undefined
        ? base
        : { anyOf: [{ type: "boolean" }, base] };
    },
    description,
  );
}

export function buildCommandSchema(
  model: CliModel,
  node: CommandNode,
  flags: readonly FlagDescriptor[],
): CommandSchema {
  const exposedArgs = node.args.filter((arg) => arg.meta?.mcp?.enabled ?? true);
  const visibleFlags = flags.filter(
    (flag) => flag.meta?.mcp?.enabled ?? !flag.hidden,
  );
  const passesRest = node.command?.stopParsing !== undefined;
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];

  function define(name: string, schema: JsonSchema, isRequired: boolean): void {
    if (Object.hasOwn(properties, name)) {
      throw new Error(
        `Command "${node.fullPath.join(" ")}" defines "${name}" more than once`,
      );
    }
    Object.defineProperty(properties, name, {
      value: schema,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    if (isRequired) {
      required.push(name);
    }
  }

  for (const arg of exposedArgs) {
    define(
      arg.name,
      resolveFieldSchema(
        arg.meta?.mcp?.schema,
        arg.toJsonSchema,
        arg.description ?? "",
      ),
      arg.isRequired && arg.env === undefined,
    );
  }
  for (const flag of visibleFlags) {
    define(
      flag.name,
      buildFlagField(flag),
      flag.required && flag.env === undefined,
    );
  }
  if (passesRest) {
    define(
      "rest",
      {
        type: "array",
        items: { type: "string" },
        description: "Extra arguments passed through verbatim",
      },
      false,
    );
  }

  const jsonSchema: JsonSchemaType = {
    type: "object",
    properties,
    additionalProperties: false,
    ...(required.length > 0 ? { required } : {}),
  };

  return {
    inputSchema: fromJsonSchema<ToolInput>(jsonSchema, validator),
    toArgv(input) {
      const args: Record<string, unknown> = {};
      for (const arg of exposedArgs) {
        const value = input[arg.name];
        if (value !== undefined && value !== null) {
          args[arg.name] = value;
        }
      }

      const flagValues: Record<string, unknown> = {};
      for (const flag of visibleFlags) {
        const value = input[flag.name];
        if (value === undefined || value === null) {
          continue;
        }
        if (flag.implicitValue !== undefined && typeof value === "boolean") {
          if (value) {
            flagValues[flag.name] = IMPLICIT_FLAG_VALUE;
          }

          continue;
        }
        flagValues[flag.name] = value;
      }

      const argv = toArgv(model, {
        commandPath: node.fullPath,
        args,
        flags: flagValues,
      });

      return passesRest && Array.isArray(input.rest)
        ? [...argv, ...(input.rest as string[])]
        : argv;
    },
  };
}
