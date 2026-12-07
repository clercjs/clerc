import type {
  JsonSchemaType,
  StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import { fromJsonSchema } from "@modelcontextprotocol/server";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import type { ArgDescriptor, CommandNode, FlagDescriptor } from "clerc";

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

function serializeFlagArgs(flag: FlagDescriptor, value: unknown): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (flag.kind === "counter") {
    return [`${flag.target}=${String(value)}`];
  }
  if (flag.kind === "array") {
    return (value as unknown[]).map((item) => `${flag.target}=${String(item)}`);
  }
  if (flag.implicitValue !== undefined && typeof value === "boolean") {
    return value ? [flag.target] : [];
  }

  return [`${flag.target}=${String(value)}`];
}

function serializePositionalArgs(
  positionals: readonly ArgDescriptor[],
  input: ToolInput,
  rejectLeadingDash: boolean,
): string[] {
  const args: string[] = [];
  let missing: string | undefined;

  for (const arg of positionals) {
    const value = isExposedArg(arg) ? input[arg.name] : undefined;
    if (value === undefined || value === null) {
      missing ??= arg.name;

      continue;
    }
    if (missing !== undefined) {
      throw new Error(`"${arg.name}" cannot be set without "${missing}"`);
    }
    for (const item of [value].flat()) {
      const text = String(item);
      if (rejectLeadingDash && text.startsWith("-")) {
        throw new Error(
          `"${arg.name}" cannot start with "-", it would be parsed as a flag`,
        );
      }
      args.push(text);
    }
  }

  return args;
}

export function buildCommandSchema(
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

  const mainArgs = node.args.filter((arg) => !arg.afterDoubleDash);
  const afterArgs = node.args.filter((arg) => arg.afterDoubleDash);
  const hasDoubleDash =
    afterArgs.length > 0 || Boolean(node.command?.argTokens.includes("--"));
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
      const main = serializePositionalArgs(mainArgs, input, hasDoubleDash);
      const after = serializePositionalArgs(afterArgs, input, false);
      const needsSeparator =
        !hasDoubleDash &&
        (main.some((value) => value.startsWith("-")) ||
          (main.length > 0 &&
            (node.children.has(main[0]) || node.aliasIndex.has(main[0]))));

      return [
        ...node.fullPath,
        ...visibleFlags.flatMap((flag) =>
          serializeFlagArgs(flag, input[flag.name]),
        ),
        ...(needsSeparator ? ["--"] : []),
        ...main,
        ...(after.length > 0 ? ["--", ...after] : []),
        ...(passesRest ? ((input.rest as string[] | undefined) ?? []) : []),
      ];
    },
  };
}
