import type {
  JsonSchemaType,
  StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import { fromJsonSchema } from "@modelcontextprotocol/server";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import type {
  ArgDescriptor,
  CliModel,
  CommandNode,
  FlagDescriptor,
} from "clerc";
import { IMPLICIT_FLAG_VALUE, toArgv as serializeArgv } from "clerc";

import type { McpFieldSchema } from "./types";

export type ToolInput = Record<string, unknown>;

type JsonSchema = Record<string, unknown>;

export interface CommandSchema {
  readonly inputSchema: StandardSchemaWithJSON<ToolInput, ToolInput>;
  readonly toArgv: (input: ToolInput) => string[];
}

const validator = new AjvJsonSchemaValidator();

const isExposedArg = (arg: ArgDescriptor): boolean =>
  arg.meta?.mcp?.enabled ?? true;

const isStandardSchemaWithJson = (
  value: unknown,
): value is StandardSchemaWithJSON =>
  typeof value === "object" &&
  value !== null &&
  "~standard" in value &&
  typeof (value as StandardSchemaWithJSON)["~standard"]?.jsonSchema?.input ===
    "function";

function stripSchemaKeyword(schema: JsonSchema): JsonSchema {
  const { $schema: _, ...rest } = schema;

  return rest;
}

function readJsonSchemaSafe(toJsonSchema: () => JsonSchema): JsonSchema {
  try {
    return stripSchemaKeyword(toJsonSchema());
  } catch {
    return { type: "string" };
  }
}

function formatDefault(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function resolveFieldSchema(
  override: McpFieldSchema | undefined,
  fallback: () => JsonSchema,
  description: string,
): JsonSchema {
  const base =
    override === undefined
      ? fallback()
      : isStandardSchemaWithJson(override)
        ? readJsonSchemaSafe(() =>
            override["~standard"].jsonSchema.input({
              target: "draft-2020-12",
            }),
          )
        : stripSchemaKeyword(override);

  return description && base.description === undefined
    ? { ...base, description }
    : base;
}

const buildArgField = (arg: ArgDescriptor): JsonSchema =>
  resolveFieldSchema(
    arg.meta?.mcp?.schema,
    () => readJsonSchemaSafe(arg.toJsonSchema),
    arg.description ?? "",
  );

function buildFlagField(flag: FlagDescriptor): JsonSchema {
  const value = flag.default;
  const hasDefault = value !== undefined && typeof value !== "function";
  const description = [
    flag.description,
    hasDefault ? `(default: ${formatDefault(value)})` : undefined,
  ]
    .filter(Boolean)
    .join(" ");

  return resolveFieldSchema(
    flag.meta?.mcp?.schema,
    () => {
      const base = readJsonSchemaSafe(flag.toJsonSchema);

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

  for (const arg of node.args) {
    if (isExposedArg(arg)) {
      define(
        arg.name,
        buildArgField(arg),
        arg.isRequired && arg.env === undefined,
      );
    }
  }

  const visibleFlags = flags.filter(
    (flag) => flag.meta?.mcp?.enabled ?? !flag.hidden,
  );
  for (const flag of visibleFlags) {
    define(
      flag.name,
      buildFlagField(flag),
      flag.required && flag.env === undefined,
    );
  }

  const passesRest = node.command?.stopParsing !== undefined;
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

  const jsonSchema = {
    type: "object",
    properties,
    additionalProperties: false,
    ...(required.length > 0 ? { required } : {}),
  } as JsonSchemaType;

  return {
    inputSchema: fromJsonSchema<ToolInput>(jsonSchema, validator),
    toArgv(input) {
      const args: Record<string, unknown> = {};
      for (const arg of node.args) {
        if (!isExposedArg(arg)) {
          continue;
        }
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

      return [
        ...serializeArgv(model, {
          commandPath: node.fullPath,
          args,
          flags: flagValues,
        }),
        ...(passesRest ? ((input.rest as string[] | undefined) ?? []) : []),
      ];
    },
  };
}
