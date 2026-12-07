import type { ArgDescriptor, CommandNode, FlagDescriptor } from "clerc";
import * as z from "zod";

export type ToolInput = Record<string, unknown>;

export interface CommandSchema {
  readonly inputSchema: z.ZodObject;
  readonly toArgv: (input: ToolInput) => string[];
}

const isExposedArg = (arg: ArgDescriptor): boolean =>
  arg.meta?.mcp?.enabled ?? true;

function fromJsonSchemaSafe(
  toJsonSchema: () => Record<string, unknown>,
): z.ZodType {
  try {
    return z.fromJSONSchema(toJsonSchema());
  } catch {
    return z.string();
  }
}

function formatDefault(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function wrapField(
  schema: z.ZodType,
  description: string,
  optional: boolean,
): z.ZodType {
  const described =
    description && schema.description === undefined
      ? schema.describe(description)
      : schema;

  return optional ? described.optional() : described;
}

const buildArgField = (arg: ArgDescriptor): z.ZodType =>
  wrapField(
    arg.meta?.mcp?.schema ?? fromJsonSchemaSafe(arg.toJsonSchema),
    arg.description ?? "",
    !arg.isRequired || arg.env !== undefined,
  );

function buildFlagField(flag: FlagDescriptor): z.ZodType {
  const schema =
    flag.meta?.mcp?.schema ??
    (flag.implicitValue === undefined
      ? fromJsonSchemaSafe(flag.toJsonSchema)
      : z.union([z.boolean(), fromJsonSchemaSafe(flag.toJsonSchema)]));
  const value = flag.default;
  const hasDefault = value !== undefined && typeof value !== "function";
  const description = [
    flag.description,
    hasDefault ? `(default: ${formatDefault(value)})` : undefined,
  ]
    .filter(Boolean)
    .join(" ");

  return wrapField(
    schema,
    description,
    !flag.required || flag.env !== undefined,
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
  const shape: Record<string, z.ZodType> = Object.create(null);

  function define(name: string, schema: z.ZodType): void {
    if (Object.hasOwn(shape, name)) {
      throw new Error(
        `Command "${node.fullPath.join(" ")}" defines "${name}" more than once`,
      );
    }
    shape[name] = schema;
  }

  for (const arg of node.args) {
    if (isExposedArg(arg)) {
      define(arg.name, buildArgField(arg));
    }
  }

  const visibleFlags = flags.filter(
    (flag) => flag.meta?.mcp?.enabled ?? !flag.hidden,
  );
  for (const flag of visibleFlags) {
    define(flag.name, buildFlagField(flag));
  }

  const mainArgs = node.args.filter((arg) => !arg.afterDoubleDash);
  const afterArgs = node.args.filter((arg) => arg.afterDoubleDash);
  const hasDoubleDash =
    afterArgs.length > 0 || Boolean(node.command?.argTokens.includes("--"));
  const passesRest = node.command?.stopParsing !== undefined;

  if (passesRest) {
    define(
      "rest",
      z
        .array(z.string())
        .optional()
        .describe("Extra arguments passed through verbatim"),
    );
  }

  return {
    inputSchema: z.strictObject(shape),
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
