import type { ArgDescriptor, FlagDescriptor } from "clerc";
import * as z from "zod";

function field(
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

export const isExposed = (arg: ArgDescriptor): boolean =>
  arg.meta?.mcp?.enabled ?? true;

export const argField = (arg: ArgDescriptor): z.ZodType =>
  field(
    arg.meta?.mcp?.schema ?? z.fromJSONSchema(arg.toJsonSchema()),
    arg.description ?? "",
    !arg.isRequired || arg.env !== undefined,
  );

export function flagField(flag: FlagDescriptor): z.ZodType {
  const schema =
    flag.meta?.mcp?.schema ??
    (flag.implicitValue === undefined
      ? z.fromJSONSchema(flag.toJsonSchema())
      : z.union([z.boolean(), z.fromJSONSchema(flag.toJsonSchema())]));
  const value = flag.default;
  const hasDefault = value !== undefined && typeof value !== "function";
  const description = [
    flag.description,
    hasDefault ? `(default: ${JSON.stringify(value)})` : undefined,
  ]
    .filter(Boolean)
    .join(" ");

  return field(schema, description, !flag.required || flag.env !== undefined);
}
