import { InvalidSchemaError, ValidationError } from "./errors";
import { findClosest } from "./suggest";
import type { IsAny } from "./utils";
import { plural } from "./utils";

export const INVALID_BOOL_MSG = "expected a boolean ('true' or 'false')";
export const INVALID_COUNTER_MSG = "expected a non-negative integer or boolean";

export interface DefaultValueFunction<T> {
  (): T;
  display?: string;
}

export type DefaultValue<T = unknown> = T | DefaultValueFunction<T>;

export interface TypeFunction<T = unknown> {
  (value: string): T;
  display?: string;
}

export type SingleType<T = any> = TypeFunction<T> | StandardSchemaV1<any, T>;

export type StrictOptions<T, Allowed> = T extends object
  ? Allowed & Readonly<Partial<Record<Exclude<keyof T, keyof Allowed>, never>>>
  : Allowed;

export type UnwrapDefault<D> = D extends () => infer R ? R : D;

type InferValidateOutput<T> =
  T extends StandardSchemaV1<any, infer U> ? U : never;

type InferStandardSchemaOutput<T extends StandardSchemaV1<any, any>> =
  T["~standard"] extends {
    readonly types?: { readonly output: infer Output } | undefined;
  }
    ? IsAny<Output> extends true
      ? any
      : unknown extends Output
        ? InferValidateOutput<T>
        : Output
    : InferValidateOutput<T>;

export type InferSingleType<T> =
  T extends StandardSchemaV1<any, any>
    ? InferStandardSchemaOutput<T>
    : T extends TypeFunction<infer U>
      ? U
      : never;

export interface StandardSchemaV1Issue {
  readonly message: string;
  readonly path?:
    readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

export type StandardSchemaV1Result<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaV1Issue[] };

export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (
    value: unknown,
  ) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>;
  readonly types?:
    { readonly input: Input; readonly output: Output } | undefined;
  readonly jsonSchema?:
    | {
        readonly input: (options: {
          readonly target: string;
        }) => Record<string, unknown>;
        readonly output?: (options: {
          readonly target: string;
        }) => Record<string, unknown>;
      }
    | undefined;
}

export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": StandardSchemaV1Props<Input, Output>;
}

export interface ClercSchema<Output = unknown> extends StandardSchemaV1<
  string,
  Output
> {
  readonly display: string;
}

export interface CounterSchema extends ClercSchema<number> {
  readonly "~kind": "counter";
}

export type FlagKind = "boolean" | "counter" | "array" | "single";

export type TypeConverter = (
  raw: unknown,
  target: string,
) => unknown | Promise<unknown>;

interface TypeDescriptor {
  readonly kind: FlagKind;
  readonly display: string;
  readonly convert?: TypeConverter;
  readonly toJsonSchema: () => Record<string, unknown>;
}

export interface ArrayConstraintOptions {
  readonly unique?: boolean;
  readonly minItems?: number;
  readonly maxItems?: number;
}

export interface ConvertArrayOptions {
  readonly strict?: boolean;
  readonly delimiter?: string;
  readonly constraints?: ArrayConstraintOptions;
}

export interface NumericSchemaOptions {
  readonly min?: number;
  readonly max?: number;
  readonly display?: string;
}

export interface StringSchemaOptions {
  readonly trim?: boolean;
  readonly nonEmpty?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: RegExp;
  readonly display?: string;
}

export const isStandardSchema = (
  value: unknown,
): value is StandardSchemaV1<any, any> =>
  typeof value === "object" && value !== null && "~standard" in value;

export function parseBooleanLiteral(raw: string): boolean | undefined {
  if (raw === "true" || raw === "1") {
    return true;
  }
  if (raw === "false" || raw === "0") {
    return false;
  }
  const lower = raw.toLowerCase();

  return lower === "true" ? true : lower === "false" ? false : undefined;
}

export function parseCounterLiteral(raw: string): number | boolean | undefined {
  const trimmed = raw.trim();
  if (trimmed !== "") {
    const num = Number(trimmed);
    if (Number.isInteger(num) && num >= 0) {
      return num;
    }
  }

  return parseBooleanLiteral(trimmed);
}

const coerceNumber = (raw: unknown): number =>
  typeof raw === "number"
    ? raw
    : typeof raw === "string" && raw.trim() !== ""
      ? Number(raw)
      : Number.NaN;

const convertNumber: TypeConverter = (raw, target) => {
  const num = coerceNumber(raw);
  if (!Number.isFinite(num)) {
    throw new ValidationError(target, raw, [
      { message: "expected a valid number" },
    ]);
  }

  return num;
};

export function convertBoolean(raw: unknown, target: string): boolean {
  if (typeof raw === "boolean") {
    return raw;
  }
  if (typeof raw === "string") {
    const parsed = parseBooleanLiteral(raw);
    if (parsed !== undefined) {
      return parsed;
    }
  }

  throw new ValidationError(target, raw, [{ message: INVALID_BOOL_MSG }]);
}

export function convertCounter(raw: unknown, target: string): number {
  if (typeof raw === "boolean") {
    return raw ? 1 : 0;
  }
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === "string") {
    const parsed = parseCounterLiteral(raw);
    if (parsed !== undefined) {
      return typeof parsed === "number" ? parsed : parsed ? 1 : 0;
    }
  }

  throw new ValidationError(target, raw, [{ message: INVALID_COUNTER_MSG }]);
}

export const stringJsonSchema = (): Record<string, unknown> => ({
  type: "string",
});

export function readStandardJsonSchema(
  schema: StandardSchemaV1<any, any>,
): Record<string, unknown> {
  const input = schema["~standard"].jsonSchema?.input;
  if (!input) {
    return stringJsonSchema();
  }
  try {
    const { $schema: _, ...rest } = input({ target: "draft-2020-12" });

    return rest;
  } catch {
    return stringJsonSchema();
  }
}

export function extractStringEnum(
  jsonSchema: Readonly<Record<string, unknown>>,
): readonly string[] | undefined {
  const source =
    jsonSchema.enum === undefined
      ? typeof jsonSchema.items === "object" && jsonSchema.items !== null
        ? (jsonSchema.items as Readonly<Record<string, unknown>>)
        : jsonSchema
      : jsonSchema;

  if (
    !Array.isArray(source.enum) ||
    source.enum.length === 0 ||
    !source.enum.every((item): item is string => typeof item === "string")
  ) {
    return undefined;
  }

  return source.enum;
}

export function validateArraySchemaOptions(
  label: string,
  isArray: boolean,
  { unique, minItems, maxItems }: ArrayConstraintOptions,
): void {
  if (!unique && minItems === undefined && maxItems === undefined) {
    return;
  }
  if (!isArray) {
    throw new InvalidSchemaError(
      `${label} array constraints (unique, minItems, maxItems) can only be used with array flags or variadic arguments.`,
    );
  }
  if (
    (minItems !== undefined && minItems < 0) ||
    (maxItems !== undefined && maxItems < 0) ||
    (minItems !== undefined && maxItems !== undefined && minItems > maxItems)
  ) {
    throw new InvalidSchemaError(`${label} has invalid item count bounds.`);
  }
}

export const withArrayJsonSchema = (
  schema: Record<string, unknown>,
  { unique, minItems, maxItems }: ArrayConstraintOptions,
): Record<string, unknown> => ({
  ...schema,
  ...(unique ? { uniqueItems: true } : {}),
  ...(minItems === undefined ? {} : { minItems }),
  ...(maxItems === undefined ? {} : { maxItems }),
});

const createSchemaConverter =
  (schema: StandardSchemaV1<any, any>): TypeConverter =>
  async (raw, target) => {
    const result = await schema["~standard"].validate(raw);
    if (result.issues) {
      const error = new ValidationError(target, raw, result.issues);
      const { enum: values } = readStandardJsonSchema(schema);
      if (typeof raw === "string" && Array.isArray(values)) {
        const candidates = values.filter(
          (v): v is string => typeof v === "string",
        );
        const maxDist = Math.min(3, Math.max(1, Math.floor(raw.length / 2)));
        const match = findClosest(raw, candidates, maxDist);
        if (match) {
          error.addHint(`a similar value exists: '${match}'`);
        }
      }

      throw error;
    }

    return result.value;
  };

const createFunctionConverter =
  (fn: TypeFunction<any>): TypeConverter =>
  (raw, target) => {
    if (typeof raw !== "string") {
      throw new ValidationError(target, raw, [
        { message: "expected a string" },
      ]);
    }
    try {
      return fn(raw);
    } catch (error) {
      const message = Error.isError(error) ? error.message : String(error);

      throw new ValidationError(target, raw, [{ message }], error);
    }
  };

function describeSingle(type: SingleType): TypeDescriptor {
  if (type === Boolean) {
    return {
      kind: "boolean",
      display: "boolean",
      convert: convertBoolean,
      toJsonSchema: () => ({ type: "boolean" }),
    };
  }
  if (type === Number) {
    return {
      kind: "single",
      display: "number",
      convert: convertNumber,
      toJsonSchema: () => ({ type: "number" }),
    };
  }
  if (type === String) {
    return {
      kind: "single",
      display: "string",
      toJsonSchema: stringJsonSchema,
    };
  }

  const display =
    "display" in type && typeof type.display === "string"
      ? type.display
      : typeof type === "function" && type.name
        ? type.name.toLowerCase()
        : "value";

  if (isStandardSchema(type)) {
    const isCounter = "~kind" in type && type["~kind"] === "counter";

    return {
      kind: isCounter ? "counter" : "single",
      display,
      convert: isCounter ? convertCounter : createSchemaConverter(type),
      toJsonSchema: () => readStandardJsonSchema(type),
    };
  }

  return {
    kind: "single",
    display,
    convert: createFunctionConverter(type),
    toJsonSchema: stringJsonSchema,
  };
}

export function describeType(
  type: SingleType,
  multiple = false,
): TypeDescriptor {
  const single = describeSingle(type);
  if (!multiple) {
    return single;
  }
  if (single.kind === "boolean" || single.kind === "counter") {
    throw new InvalidSchemaError(
      'Cannot combine "multiple: true" with Boolean or Counter flags. Use "Types.Counter" to count occurrences.',
    );
  }

  return {
    kind: "array",
    display: `${single.display}...`,
    convert: single.convert,
    toJsonSchema: () => ({ type: "array", items: single.toJsonSchema() }),
  };
}

function validateArrayConstraints(
  target: string,
  values: readonly unknown[],
  { unique, minItems, maxItems }: ArrayConstraintOptions,
): void {
  if (minItems !== undefined && values.length < minItems) {
    throw new ValidationError(target, values, [
      { message: `expected at least ${minItems} ${plural(minItems, "item")}` },
    ]);
  }
  if (maxItems !== undefined && values.length > maxItems) {
    throw new ValidationError(target, values, [
      { message: `expected at most ${maxItems} ${plural(maxItems, "item")}` },
    ]);
  }
  if (unique) {
    const seen = new Set<unknown>();
    for (const item of values) {
      if (seen.has(item)) {
        throw new ValidationError(target, values, [
          { message: `duplicate value '${String(item)}'` },
        ]);
      }
      seen.add(item);
    }
  }
}

export async function convertResolvedSingle(
  convert: TypeConverter | undefined,
  target: string,
  value: unknown,
): Promise<unknown> {
  if (convert) {
    return convert(value, target);
  }
  if (typeof value !== "string") {
    throw new ValidationError(target, value, [
      { message: "expected a string" },
    ]);
  }

  return value;
}

export async function convertItemList(
  convert: TypeConverter | undefined,
  target: string,
  items: readonly unknown[],
  constraints?: ArrayConstraintOptions,
): Promise<unknown[]> {
  const converted = await Promise.all(
    items.map((item) => convertResolvedSingle(convert, target, item)),
  );
  if (constraints) {
    validateArrayConstraints(target, converted, constraints);
  }

  return converted;
}

export async function convertArrayValue(
  convert: TypeConverter | undefined,
  target: string,
  value: unknown,
  options: ConvertArrayOptions = {},
): Promise<unknown[]> {
  const { strict = false, delimiter = ",", constraints } = options;
  if (Array.isArray(value)) {
    return convertItemList(convert, target, value, constraints);
  }
  if (!strict && typeof value === "string") {
    const items =
      value.trim() === "" ? [] : value.split(delimiter).map((s) => s.trim());

    return convertItemList(convert, target, items, constraints);
  }

  throw new ValidationError(target, value, [
    {
      message: strict ? "expected an array" : "expected an array or string",
    },
  ]);
}

const fail = (
  message: string,
): { readonly issues: readonly [StandardSchemaV1Issue] } => ({
  issues: [{ message }],
});

const createSchema = <T>(
  display: string,
  jsonSchema: Readonly<Record<string, unknown>>,
  validate: (raw: unknown) => StandardSchemaV1Result<T>,
): ClercSchema<T> => ({
  display,
  "~standard": {
    version: 1,
    vendor: "clerc",
    validate,
    jsonSchema: { input: () => ({ ...jsonSchema }) },
  },
});

const Counter: CounterSchema = {
  ...createSchema<number>("count", { type: "integer", minimum: 0 }, (raw) => {
    const num = coerceNumber(raw);

    return Number.isInteger(num) && num >= 0
      ? { value: num }
      : fail("expected a non-negative integer");
  }),
  "~kind": "counter",
};

function Enum<const T extends string>(...values: readonly T[]): ClercSchema<T> {
  if (values.length === 0) {
    throw new InvalidSchemaError("Types.Enum requires at least one value.");
  }

  return createSchema<T>(
    values.join("|"),
    { type: "string", enum: [...values] },
    (raw) =>
      typeof raw === "string" && values.includes(raw as T)
        ? { value: raw as T }
        : fail(`expected one of: ${values.map((v) => `'${v}'`).join(", ")}`),
  );
}

function formatNumericLabel(
  kind: "integer" | "number",
  min?: number,
  max?: number,
): string {
  if (min !== undefined && max !== undefined) {
    return `${min}..${max}`;
  }
  if (min !== undefined) {
    return `>=${min}`;
  }
  if (max !== undefined) {
    return `<=${max}`;
  }

  return kind;
}

function createNumericSchema(
  kind: "integer" | "number",
  options: NumericSchemaOptions = {},
): ClercSchema<number> {
  const { min, max, display } = options;
  if (min !== undefined && max !== undefined && min > max) {
    throw new InvalidSchemaError(
      `Types.${kind === "integer" ? "Integer" : "Number"} invalid bounds: min (${min}) must be <= max (${max}).`,
    );
  }

  const noun = kind === "integer" ? "an integer" : "a number";

  return createSchema<number>(
    display ?? formatNumericLabel(kind, min, max),
    {
      type: kind,
      ...(min !== undefined && { minimum: min }),
      ...(max !== undefined && { maximum: max }),
    },
    (raw) => {
      const num = coerceNumber(raw);
      if (kind === "integer" ? !Number.isInteger(num) : !Number.isFinite(num)) {
        return fail(`expected ${noun}`);
      }
      if (min !== undefined && num < min) {
        return fail(
          max === undefined
            ? `expected ${noun} >= ${min}`
            : `expected ${noun} between ${min} and ${max}`,
        );
      }
      if (max !== undefined && num > max) {
        return fail(
          min === undefined
            ? `expected ${noun} <= ${max}`
            : `expected ${noun} between ${min} and ${max}`,
        );
      }

      return { value: num };
    },
  );
}

function StringType(options: StringSchemaOptions = {}): ClercSchema<string> {
  const {
    trim = false,
    nonEmpty = false,
    pattern,
    display,
    maxLength,
  } = options;
  let minLength = options.minLength;
  if (minLength !== undefined) {
    minLength = Math.max(minLength, nonEmpty ? 1 : 0);
  } else if (nonEmpty) {
    minLength = 1;
  }

  if (
    minLength !== undefined &&
    maxLength !== undefined &&
    minLength > maxLength
  ) {
    throw new InvalidSchemaError(
      `Types.String invalid length bounds: minLength (${minLength}) must be <= maxLength (${maxLength}).`,
    );
  }

  return createSchema<string>(
    display ?? "string",
    {
      type: "string",
      ...(minLength !== undefined && { minLength }),
      ...(maxLength !== undefined && { maxLength }),
      ...(pattern !== undefined && { pattern: pattern.source }),
    },
    (raw) => {
      if (typeof raw !== "string") {
        return fail("expected a string");
      }
      const value = trim ? raw.trim() : raw;
      if (nonEmpty && value.length === 0) {
        return fail("expected a non-empty string");
      }
      if (minLength !== undefined && value.length < minLength) {
        return fail(
          `expected a string with at least ${minLength} ${plural(minLength, "character")}`,
        );
      }
      if (maxLength !== undefined && value.length > maxLength) {
        return fail(
          `expected a string with at most ${maxLength} ${plural(maxLength, "character")}`,
        );
      }
      if (pattern !== undefined) {
        pattern.lastIndex = 0;
        if (!pattern.test(value)) {
          return fail(`expected value matching ${pattern}`);
        }
      }

      return { value };
    },
  );
}

export const Types = {
  Counter,
  Enum,
  Integer: (options?: NumericSchemaOptions) =>
    createNumericSchema("integer", options),
  Number: (options?: NumericSchemaOptions) =>
    createNumericSchema("number", options),
  String: StringType,
  Regex: (pattern: RegExp, display?: string) =>
    StringType({ pattern, display: display ?? pattern.toString() }),
} as const;
