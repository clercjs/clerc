import {
  ConstraintError,
  InvalidSchemaError,
  MissingFlagValueError,
  MissingRequiredFlagError,
  UnknownFlagError,
  ValidationError,
} from "./errors";
import type { ArgvFlagSpec, InvalidFlagValue } from "./parser";
import { IMPLICIT_FLAG_VALUE } from "./parser";
import type {
  ArrayConstraintOptions,
  CounterSchema,
  DefaultValue,
  FlagKind,
  InferSingleType,
  SingleType,
  StrictOptions,
  TypeConverter,
  UnwrapDefault,
} from "./schema";
import {
  convertBoolean,
  convertCounter,
  convertItemList,
  convertResolvedSingle,
  describeType,
  isStandardSchema,
  validateArraySchemaOptions,
  withArrayJsonSchema,
} from "./schema";
import { findClosest } from "./suggest";
import type {
  CompletionOption,
  GroupDefinition,
  ResolveValidationResult,
} from "./types";
import type { IsAny, MaybeArray, Prettify } from "./utils";
import {
  evaluateDefault,
  formatFlagName,
  joinList,
  kebabCase,
  toArray,
} from "./utils";

export type { ArrayConstraintOptions };
export interface FlagCustomMeta {}
export type FlagMeta = FlagCustomMeta & Record<string, unknown>;

export const FLAGS_NODE: unique symbol = Symbol.for("clerc.flags");

export type ConstraintKind = "exclusive" | "oneOf" | "atLeastOne" | "together";

export interface ConstraintOptions {
  readonly message?: string;
  readonly hints?: readonly string[];
}

export interface ConstraintBranch {
  readonly flags: readonly string[];
  readonly requiredFlags: readonly string[];
}

export interface FlagConstraint extends ConstraintOptions {
  readonly kind: ConstraintKind;
  readonly flags: readonly string[];
  readonly branches: readonly ConstraintBranch[];
  readonly group?: string;
}

interface FlagSharedMeta extends ArrayConstraintOptions {
  readonly short?: string;
  readonly description?: string;
  readonly placeholder?: string;
  readonly delimiter?: string;
  readonly env?: string;
  readonly group?: string;
  readonly deprecated?: boolean | string;
  readonly complete?: CompletionOption;
  readonly meta?: FlagMeta;
}

export interface FlagOptions<
  T extends SingleType = SingleType,
> extends FlagSharedMeta {
  readonly type: T;
  readonly multiple?: boolean;
  readonly aliases?: MaybeArray<string>;
  readonly default?: DefaultValue;
  readonly implicitValue?: DefaultValue;
  readonly required?: boolean;
  readonly negatable?: boolean;
  readonly hidden?: boolean;
}

export type FlagDefinitionValue = FlagOptions | SingleType;
export type FlagsDefinition = Record<string, FlagDefinitionValue>;

export interface FlagsGroupNode<F = any> {
  readonly [FLAGS_NODE]: "group";
  readonly title: string;
  readonly flags: F;
}

export interface FlagsConstraintNode<Out = any> {
  readonly [FLAGS_NODE]: ConstraintKind;
  readonly "branches": readonly FlagsInput[];
  readonly "options"?: ConstraintOptions;
  readonly "~types"?: Out;
}

export type FlagsInput =
  | FlagsDefinition
  | FlagsGroupNode
  | FlagsConstraintNode
  | readonly FlagsInput[];

type ContextualFlagValue<V> = [V] extends [never]
  ? FlagDefinitionValue
  : V extends SingleType
    ? V
    : StrictOptions<V, FlagOptions>;

type ContextualFlags<Flags extends Record<string, any>> = {
  readonly [K in keyof Flags]: ContextualFlagValue<Flags[K]>;
};

type ValidateTupleItem<V> = [V] extends [never]
  ? FlagsInput
  : typeof FLAGS_NODE extends keyof V
    ? V
    : V extends readonly unknown[]
      ? readonly FlagsInput[]
      : V extends Record<string, any>
        ? ContextualFlags<V>
        : FlagsInput;

type ContextualFlagsMember<K, V, Root> = [V] extends [never]
  ? K extends number | `${number}`
    ? FlagsInput
    : FlagDefinitionValue
  : typeof FLAGS_NODE extends keyof Root
    ? V
    : Root extends readonly unknown[]
      ? number extends Root["length"]
        ? FlagsInput
        : ValidateTupleItem<V>
      : ContextualFlagValue<V>;

export type ValidateFlagsInput<F> = {
  readonly [K in keyof F]: ContextualFlagsMember<K, F[K], NoInfer<F>>;
};

export interface FlagDescriptor extends FlagSharedMeta {
  readonly name: string;
  readonly target: string;
  readonly aliases: readonly string[];
  readonly kind: FlagKind;
  readonly display: string;
  readonly default?: unknown;
  readonly implicitValue?: unknown;
  readonly unique: boolean;
  readonly required: boolean;
  readonly negatable: boolean;
  readonly hidden: boolean;
  readonly toJsonSchema: () => Record<string, unknown>;
}

type InferFlagDefault<T extends FlagDefinitionValue, Fallback> = T extends {
  readonly default: infer D;
}
  ? [D] extends [undefined]
    ? Fallback
    : UnwrapDefault<D>
  : Fallback;

type InferFlagImplicitValue<T extends FlagDefinitionValue> = T extends {
  readonly implicitValue: infer D;
}
  ? [D] extends [undefined]
    ? never
    : UnwrapDefault<D>
  : never;

type IsTypeAny<T extends FlagDefinitionValue> =
  IsAny<T> extends true
    ? true
    : T extends { readonly type: infer Type }
      ? IsAny<Type> extends true
        ? true
        : false
      : false;

type IsBooleanConstructor<T> = [T] extends [BooleanConstructor]
  ? [BooleanConstructor] extends [T]
    ? true
    : false
  : false;

type InferSingleFlag<T extends FlagDefinitionValue> =
  IsTypeAny<T> extends true
    ? any
    : T extends CounterSchema | { readonly type: CounterSchema }
      ? number
      : T extends { readonly type: infer Item; readonly multiple: true }
        ? InferSingleType<Item>[]
        : T extends { readonly type: infer Item }
          ? | InferSingleType<Item>
            | InferFlagImplicitValue<T>
            | InferFlagDefault<
                T,
                IsBooleanConstructor<Item> extends true
                  ? never
                  : T extends { readonly required: true }
                    ? never
                    : undefined
              >
          : T extends SingleType
            ? | InferSingleType<T>
              | (IsBooleanConstructor<T> extends true ? never : undefined)
            : never;

export type InferFlags<T extends Record<string, any>> = Prettify<{
  -readonly [K in keyof T]: T[K] extends FlagDefinitionValue
    ? InferSingleFlag<T[K]>
    : never;
}>;

type SimplifyUnion<T> = T extends unknown
  ? { -readonly [K in keyof T]: T[K] } & {}
  : never;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

type KnownKeys<T> = T extends unknown
  ? string extends keyof T
    ? never
    : keyof T
  : never;

export type MergeFlagsTypes<Base, Next> = SimplifyUnion<
  DistributiveOmit<Base, KnownKeys<Next>> & Next
>;

type MergeFlagsTuple<
  Items extends readonly unknown[],
  Acc = {},
> = Items extends readonly [infer Head, ...infer Tail]
  ? MergeFlagsTuple<Tail, MergeFlagsTypes<Acc, InferFlagsInput<Head>>>
  : Acc;

export type InferFlagsInput<F> =
  F extends FlagsConstraintNode<infer Out>
    ? Out
    : F extends FlagsGroupNode<infer Inner>
      ? InferFlagsInput<Inner>
      : F extends readonly unknown[]
        ? MergeFlagsTuple<F>
        : F extends Record<string, any>
          ? InferFlags<F>
          : {};

type UnionToIntersection<U> = (
  U extends unknown ? (k: U) => void : never
) extends (k: infer I) => void
  ? I
  : never;

type AllKeys<T> = T extends unknown ? keyof T : never;

type PropType<T, K extends PropertyKey> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : never
  : never;

type IsSingleKey<T> = [AllKeys<T>] extends [never]
  ? false
  : [UnionToIntersection<AllKeys<T>>] extends [never]
    ? false
    : true;

type PresentValue<V> = Exclude<V, undefined>;

type InactiveFlagValue<V> = [V] extends [boolean]
  ? false
  : [V] extends [readonly unknown[]]
    ? V
    : [V] extends [number]
      ? number
      : undefined;

type InferInactiveSingleFlag<T extends FlagDefinitionValue> =
  IsTypeAny<T> extends true
    ? any
    : T extends { readonly type: infer Item; readonly multiple: true }
      ? InferSingleType<Item>[]
      : T extends CounterSchema | { readonly type: CounterSchema }
        ? number
        : InferFlagDefault<
            T,
            T extends { readonly type: infer Item }
              ? IsBooleanConstructor<Item> extends true
                ? false
                : undefined
              : IsBooleanConstructor<T> extends true
                ? false
                : undefined
          >;

type InferInactiveFlags<T extends Record<string, any>> = Prettify<{
  -readonly [K in keyof T]: T[K] extends FlagDefinitionValue
    ? InferInactiveSingleFlag<T[K]>
    : never;
}>;

type MergeInactiveTuple<
  Items extends readonly unknown[],
  Acc = {},
> = Items extends readonly [infer Head, ...infer Tail]
  ? MergeInactiveTuple<
      Tail,
      MergeFlagsTypes<Acc, InferInactiveFlagsInput<Head>>
    >
  : Acc;

type InferInactiveFlagsInput<F> =
  F extends FlagsConstraintNode<infer Out>
    ? InactiveFlags<Out>
    : F extends FlagsGroupNode<infer Inner>
      ? InferInactiveFlagsInput<Inner>
      : F extends readonly unknown[]
        ? MergeInactiveTuple<F>
        : F extends Record<string, any>
          ? InferInactiveFlags<F>
          : {};

type InactiveFlags<T> = {
  -readonly [K in AllKeys<T>]: InactiveFlagValue<PropType<T, K>>;
};

type PresentFlags<T> = {
  -readonly [K in AllKeys<T>]: PresentValue<PropType<T, K>>;
};

type ActiveBranchFlags<Raw> =
  IsSingleKey<Raw> extends true ? PresentFlags<Raw> : Raw;

type RawBranches<Branches extends readonly unknown[]> = {
  readonly [I in keyof Branches]: InferFlagsInput<Branches[I]>;
};

type BranchConstituents<RawTuple extends readonly unknown[], Base> = {
  readonly [I in keyof RawTuple]: MergeFlagsTypes<
    Base,
    ActiveBranchFlags<RawTuple[I]>
  >;
}[number];

type InferOneOfTuple<Branches extends readonly unknown[]> = SimplifyUnion<
  BranchConstituents<RawBranches<Branches>, MergeInactiveTuple<Branches>>
>;

type InferExclusiveTuple<Branches extends readonly unknown[]> = SimplifyUnion<
  | BranchConstituents<RawBranches<Branches>, MergeInactiveTuple<Branches>>
  | MergeInactiveTuple<Branches>
>;

type InferTogether<F> = SimplifyUnion<
  PresentFlags<InferFlagsInput<F>> | InferInactiveFlagsInput<F>
>;

function isPlainConstraintOptions(value: unknown): value is ConstraintOptions {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    FLAGS_NODE in value
  ) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.some((k) => k !== "message" && k !== "hints")) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  if (
    "message" in rec &&
    rec.message !== undefined &&
    typeof rec.message !== "string"
  ) {
    return false;
  }
  if ("hints" in rec && rec.hints !== undefined && !Array.isArray(rec.hints)) {
    return false;
  }

  return true;
}

function createMultiBranchConstraint(
  kind: "oneOf" | "exclusive",
  args: readonly unknown[],
): FlagsConstraintNode {
  const last = args.at(-1);
  const hasOpts = args.length >= 3 && isPlainConstraintOptions(last);

  return {
    [FLAGS_NODE]: kind,
    branches: (hasOpts ? args.slice(0, -1) : args) as readonly FlagsInput[],
    options: hasOpts ? last : undefined,
  };
}

export function oneOf<const B1 extends FlagsInput, const B2 extends FlagsInput>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  options: ConstraintOptions,
): FlagsConstraintNode<InferOneOfTuple<readonly [B1, B2]>>;
export function oneOf<
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const B3 extends FlagsInput,
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  third: ValidateFlagsInput<B3>,
  options: ConstraintOptions,
): FlagsConstraintNode<InferOneOfTuple<readonly [B1, B2, B3]>>;
export function oneOf<
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const B3 extends FlagsInput,
  const B4 extends FlagsInput,
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  third: ValidateFlagsInput<B3>,
  fourth: ValidateFlagsInput<B4>,
  options: ConstraintOptions,
): FlagsConstraintNode<InferOneOfTuple<readonly [B1, B2, B3, B4]>>;
export function oneOf<
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const Rest extends readonly FlagsInput[] = readonly [],
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  ...rest: { readonly [I in keyof Rest]: ValidateFlagsInput<Rest[I]> }
): FlagsConstraintNode<InferOneOfTuple<readonly [B1, B2, ...Rest]>>;
export function oneOf(...args: readonly unknown[]): FlagsConstraintNode {
  return createMultiBranchConstraint("oneOf", args);
}

export function exclusive<
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  options: ConstraintOptions,
): FlagsConstraintNode<InferExclusiveTuple<readonly [B1, B2]>>;
export function exclusive<
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const B3 extends FlagsInput,
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  third: ValidateFlagsInput<B3>,
  options: ConstraintOptions,
): FlagsConstraintNode<InferExclusiveTuple<readonly [B1, B2, B3]>>;
export function exclusive<
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const B3 extends FlagsInput,
  const B4 extends FlagsInput,
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  third: ValidateFlagsInput<B3>,
  fourth: ValidateFlagsInput<B4>,
  options: ConstraintOptions,
): FlagsConstraintNode<InferExclusiveTuple<readonly [B1, B2, B3, B4]>>;
export function exclusive<
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const Rest extends readonly FlagsInput[] = readonly [],
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  ...rest: { readonly [I in keyof Rest]: ValidateFlagsInput<Rest[I]> }
): FlagsConstraintNode<InferExclusiveTuple<readonly [B1, B2, ...Rest]>>;
export function exclusive(...args: readonly unknown[]): FlagsConstraintNode {
  return createMultiBranchConstraint("exclusive", args);
}

export const together = <const F extends FlagsInput>(
  flags: ValidateFlagsInput<F>,
  options?: ConstraintOptions,
): FlagsConstraintNode<InferTogether<F>> => ({
  [FLAGS_NODE]: "together",
  branches: [flags as FlagsInput],
  options,
});

export const atLeastOne = <const F extends FlagsInput>(
  flags: ValidateFlagsInput<F>,
  options?: ConstraintOptions,
): FlagsConstraintNode<InferFlagsInput<F>> => ({
  [FLAGS_NODE]: "atLeastOne",
  branches: [flags as FlagsInput],
  options,
});

export const createFlagsGroup = <F extends FlagsInput>(
  title: string,
  flags: F,
): FlagsGroupNode<F> => ({
  [FLAGS_NODE]: "group",
  title,
  flags,
});

export const isFlagsNode = (
  value: unknown,
): value is FlagsGroupNode | FlagsConstraintNode =>
  typeof value === "object" && value !== null && FLAGS_NODE in value;

interface CompiledFlagEntry extends FlagDescriptor {
  readonly convert?: TypeConverter;
}

export interface CompiledFlags {
  readonly entries: readonly CompiledFlagEntry[];
  readonly byName: ReadonlyMap<string, CompiledFlagEntry>;
  readonly specs: readonly ArgvFlagSpec[];
  readonly knownNames: readonly string[];
}

interface CompiledFlagSet {
  readonly flags: CompiledFlags;
  readonly constraints: readonly FlagConstraint[];
  readonly groups: readonly GroupDefinition[];
  readonly declaredNames: ReadonlySet<string>;
}

const normalizeFlagValue = (flag: FlagDefinitionValue): FlagOptions =>
  typeof flag === "function" || isStandardSchema(flag)
    ? { type: flag as SingleType }
    : (flag as FlagOptions);

const implicitDefault = (kind: FlagKind): unknown =>
  kind === "array"
    ? []
    : kind === "boolean"
      ? false
      : kind === "counter"
        ? 0
        : undefined;

export const createBuiltinFlagDescriptor = (
  name: string,
  short: string | undefined,
  description: string,
  kind: "boolean" | "counter" = "boolean",
): FlagDescriptor => ({
  name,
  target: formatFlagName(name),
  short,
  aliases: [],
  kind,
  display: "boolean",
  description,
  unique: false,
  required: false,
  negatable: false,
  hidden: false,
  toJsonSchema: () =>
    kind === "counter" ? { type: "integer", minimum: 0 } : { type: "boolean" },
});

function compileSingleFlagEntry(
  name: string,
  rawDef: FlagDefinitionValue,
  groupTitle: string | undefined,
  suppressGlobalRequired: boolean,
): { readonly entry: CompiledFlagEntry; readonly declaredRequired: boolean } {
  const norm = normalizeFlagValue(rawDef);
  if (norm.required && norm.default !== undefined) {
    throw new InvalidSchemaError(
      `Flag "${name}" cannot be both required and have a default value.`,
    );
  }

  const { kind, display, convert, toJsonSchema } = describeType(
    norm.type,
    Boolean(norm.multiple),
  );
  if (norm.delimiter !== undefined && (kind !== "array" || !norm.delimiter)) {
    throw new InvalidSchemaError(
      `Flag "${name}" delimiter requires a non-empty string on an array flag.`,
    );
  }
  if (norm.implicitValue !== undefined && kind !== "single") {
    throw new InvalidSchemaError(
      `Flag "${name}" implicitValue can only be used with single-value flag types.`,
    );
  }
  validateArraySchemaOptions(`Flag "${name}"`, kind === "array", norm);

  const declaredRequired = Boolean(norm.required);
  const aliases = norm.aliases ? toArray(norm.aliases).map(kebabCase) : [];
  const negatable = kind === "boolean" && norm.negatable !== false;

  return {
    declaredRequired,
    entry: {
      name,
      target: formatFlagName(name),
      short: norm.short,
      aliases,
      kind,
      display,
      description: norm.description,
      placeholder: norm.placeholder,
      default: norm.default,
      implicitValue: norm.implicitValue,
      delimiter: norm.delimiter,
      unique: Boolean(norm.unique),
      minItems: norm.minItems,
      maxItems: norm.maxItems,
      required: suppressGlobalRequired ? false : declaredRequired,
      env: norm.env,
      negatable,
      group: norm.group ?? groupTitle,
      hidden: Boolean(norm.hidden),
      deprecated: norm.deprecated,
      complete: norm.complete,
      meta: norm.meta,
      toJsonSchema:
        kind === "array" &&
        (norm.unique ||
          norm.minItems !== undefined ||
          norm.maxItems !== undefined)
          ? () => withArrayJsonSchema(toJsonSchema(), norm)
          : toJsonSchema,
      convert,
    },
  };
}

const flagToArgvSpec = (flag: FlagDescriptor): ArgvFlagSpec => ({
  key: flag.name,
  kind: flag.kind,
  short: flag.short,
  aliases: flag.aliases.length > 0 ? flag.aliases : undefined,
  negatable: flag.kind === "boolean" ? flag.negatable : undefined,
  optionalValue: flag.implicitValue !== undefined,
});

function buildCompiledFlags(
  entries: readonly CompiledFlagEntry[],
): CompiledFlags {
  const byName = new Map<string, CompiledFlagEntry>();
  const specs: ArgvFlagSpec[] = [];
  const knownNames: string[] = [];

  for (const entry of entries) {
    byName.set(entry.name, entry);
    specs.push(flagToArgvSpec(entry));
    knownNames.push(kebabCase(entry.name), ...entry.aliases);
  }

  return { entries, byName, specs, knownNames };
}

export function compileFlagsInputs(
  inputs: readonly (FlagsInput | undefined)[],
): CompiledFlagSet {
  const entryMap = new Map<string, CompiledFlagEntry>();
  const constraints: FlagConstraint[] = [];
  const groups: GroupDefinition[] = [];
  const seenGroups = new Set<string>();

  function ensureGroup(title: string): void {
    const trimmed = title.trim();
    if (!trimmed) {
      throw new InvalidSchemaError("Flag group title cannot be empty.");
    }
    if (!seenGroups.has(title)) {
      seenGroups.add(title);
      groups.push({ key: title, title });
    }
  }

  function walk(
    node: FlagsInput | undefined,
    groupTitle: string | undefined,
    suppressRequired: boolean,
    directGroupTitle?: string,
  ): ConstraintBranch {
    if (!node) {
      return { flags: [], requiredFlags: [] };
    }

    if (Array.isArray(node)) {
      const flags: string[] = [];
      const requiredFlags: string[] = [];
      for (const item of node) {
        const res = walk(item, groupTitle, suppressRequired);
        flags.push(...res.flags);
        requiredFlags.push(...res.requiredFlags);
      }

      return { flags, requiredFlags };
    }

    if (isFlagsNode(node)) {
      if (node[FLAGS_NODE] === "group") {
        ensureGroup(node.title);
        const inner = node.flags as FlagsInput;
        const isDirectConstraint =
          isFlagsNode(inner) && inner[FLAGS_NODE] !== "group";

        return walk(
          inner,
          node.title,
          suppressRequired,
          isDirectConstraint ? node.title : undefined,
        );
      }

      const kind = node[FLAGS_NODE];
      const childSuppress =
        suppressRequired ||
        kind === "oneOf" ||
        kind === "exclusive" ||
        kind === "together";

      if (kind === "oneOf" || kind === "exclusive") {
        if (node.branches.length < 2) {
          throw new InvalidSchemaError(
            `Constraint "${kind}" requires at least 2 branches.`,
          );
        }
        const seenInConstraint = new Set<string>();
        const allFlags: string[] = [];
        const allRequired: string[] = [];
        const branches: ConstraintBranch[] = [];

        for (const branchInput of node.branches) {
          const branch = walk(branchInput, groupTitle, childSuppress);
          if (branch.flags.length === 0) {
            throw new InvalidSchemaError(
              `Constraint "${kind}" branch must define at least one flag.`,
            );
          }
          for (const f of branch.flags) {
            if (seenInConstraint.has(f)) {
              throw new InvalidSchemaError(
                `Flag "${f}" appears in multiple branches of "${kind}".`,
              );
            }
            seenInConstraint.add(f);
            allFlags.push(f);
          }
          allRequired.push(...branch.requiredFlags);
          branches.push(branch);
        }

        constraints.push({
          kind,
          flags: allFlags,
          branches,
          group: directGroupTitle,
          message: node.options?.message,
          hints: node.options?.hints,
        });

        return { flags: allFlags, requiredFlags: allRequired };
      }

      const inner = walk(node.branches[0], groupTitle, childSuppress);
      const minFlags = kind === "together" ? 2 : 1;
      if (inner.flags.length < minFlags) {
        throw new InvalidSchemaError(
          `Constraint "${kind}" requires at least ${minFlags} distinct flag${minFlags > 1 ? "s" : ""}.`,
        );
      }
      const uniqueFlags = [...new Set(inner.flags)];
      if (uniqueFlags.length < minFlags) {
        throw new InvalidSchemaError(
          `Constraint "${kind}" requires at least ${minFlags} distinct flags.`,
        );
      }

      constraints.push({
        kind,
        flags: uniqueFlags,
        branches: uniqueFlags.map((f) => ({ flags: [f], requiredFlags: [f] })),
        group: directGroupTitle,
        message: node.options?.message,
        hints: node.options?.hints,
      });

      return { flags: uniqueFlags, requiredFlags: inner.requiredFlags };
    }

    const record = node as FlagsDefinition;
    const flags: string[] = [];
    const requiredFlags: string[] = [];
    for (const name of Object.keys(record)) {
      const { entry, declaredRequired } = compileSingleFlagEntry(
        name,
        record[name],
        groupTitle,
        suppressRequired,
      );
      if (entry.group && !seenGroups.has(entry.group)) {
        seenGroups.add(entry.group);
        groups.push({ key: entry.group, title: entry.group });
      }
      entryMap.set(name, entry);
      flags.push(name);
      if (declaredRequired) {
        requiredFlags.push(name);
      }
    }

    return { flags, requiredFlags };
  }

  for (const input of inputs) {
    walk(input, undefined, false);
  }

  const entries = [...entryMap.values()];

  return {
    flags: buildCompiledFlags(entries),
    constraints,
    groups,
    declaredNames: new Set(entryMap.keys()),
  };
}

async function resolveTypedFlagValue(
  entry: CompiledFlagEntry,
  value: unknown,
  strictArray = false,
): Promise<unknown> {
  switch (entry.kind) {
    case "boolean": {
      return convertBoolean(value, entry.target);
    }
    case "counter": {
      return convertCounter(value, entry.target);
    }
    case "array": {
      if (Array.isArray(value)) {
        return convertItemList(entry.convert, entry.target, value, entry);
      }
      if (!strictArray && typeof value === "string") {
        const delimiter = entry.delimiter ?? ",";
        const items =
          value.trim() === ""
            ? []
            : value.split(delimiter).map((s) => s.trim());

        return convertItemList(entry.convert, entry.target, items, entry);
      }

      throw new ValidationError(entry.target, value, [
        {
          message: strictArray
            ? "expected an array"
            : "expected an array or string",
        },
      ]);
    }
    case "single": {
      return convertResolvedSingle(entry.convert, entry.target, value);
    }
  }
}

export interface FlagResolutionState {
  readonly flags: Record<string, any>;
  readonly provided: Set<string>;
}

export async function resolveExplicitFlags(
  compiled: CompiledFlags,
  rawFlags: Record<string, any>,
  explicitlyProvided: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): Promise<FlagResolutionState> {
  const flags: Record<string, any> = {};
  const provided = new Set<string>(explicitlyProvided);

  for (const entry of compiled.entries) {
    const { name, kind, target, convert } = entry;
    const rawValue = Object.hasOwn(rawFlags, name) ? rawFlags[name] : undefined;

    if (provided.has(name)) {
      if (rawValue === IMPLICIT_FLAG_VALUE) {
        flags[name] = evaluateDefault(entry.implicitValue);
      } else if (kind === "boolean" || kind === "counter") {
        flags[name] = rawValue;
      } else if (kind === "array") {
        const items = entry.delimiter
          ? (rawValue as string[]).flatMap((v) => v.split(entry.delimiter!))
          : (rawValue as string[]);
        flags[name] = await convertItemList(convert, target, items, entry);
      } else {
        flags[name] = convert
          ? await convert(rawValue as string, target)
          : rawValue;
      }

      continue;
    }

    const envValue = entry.env ? env[entry.env] : undefined;
    if (envValue !== undefined && envValue !== "") {
      provided.add(name);
      flags[name] = await resolveTypedFlagValue(entry, envValue);
    }
  }

  return { flags, provided };
}

function buildUnknownFlagHints(
  unknownTokens: readonly string[],
  knownFlagNames: readonly string[],
): string[] {
  const hints: string[] = [];
  for (const token of unknownTokens) {
    const bare = token.startsWith("--")
      ? token.slice(2)
      : token.startsWith("-")
        ? token.slice(1)
        : token;
    if (bare.length <= 1) {
      continue;
    }
    const suggestion = findClosest(kebabCase(bare), knownFlagNames, 3);
    if (suggestion) {
      hints.push(`a similar option exists: '${formatFlagName(suggestion)}'`);
    }
  }

  return hints;
}

export async function resolveStructuredFlags(
  compiled: CompiledFlags,
  knownFlagNames: readonly string[],
  inputFlags: Readonly<Record<string, unknown>> | undefined,
  env: Readonly<Record<string, string | undefined>> = {},
  strictFlags = true,
  builtinKeys?: ReadonlySet<string>,
): Promise<{
  readonly state: FlagResolutionState;
  readonly unknown: Record<string, unknown>;
}> {
  const flags: Record<string, any> = {};
  const provided = new Set<string>();
  const unknown: Record<string, unknown> = Object.create(null);

  if (inputFlags) {
    const unknownKeys: string[] = [];
    for (const key of Object.keys(inputFlags)) {
      const value = inputFlags[key];
      if (value === undefined) {
        continue;
      }
      if (!compiled.byName.has(key) && !builtinKeys?.has(key)) {
        unknown[key] = value;
        unknownKeys.push(key);
      }
    }
    if (strictFlags && unknownKeys.length > 0) {
      throw new UnknownFlagError(
        unknownKeys,
        buildUnknownFlagHints(unknownKeys, knownFlagNames),
      );
    }
  }

  for (const entry of compiled.entries) {
    const { name, target } = entry;
    if (
      inputFlags &&
      Object.hasOwn(inputFlags, name) &&
      inputFlags[name] !== undefined
    ) {
      const rawValue = inputFlags[name];
      provided.add(name);
      if (rawValue === IMPLICIT_FLAG_VALUE) {
        if (entry.implicitValue === undefined) {
          throw new ValidationError(target, rawValue, [
            { message: "option does not accept an implicit value" },
          ]);
        }
        flags[name] = evaluateDefault(entry.implicitValue);
      } else {
        flags[name] = await resolveTypedFlagValue(entry, rawValue, true);
      }
    } else if (entry.env && env[entry.env]) {
      provided.add(name);
      flags[name] = await resolveTypedFlagValue(entry, env[entry.env]);
    }
  }

  return { state: { flags, provided }, unknown };
}

export async function applyResolvedFlags(
  compiled: CompiledFlags,
  state: FlagResolutionState,
  patch: Readonly<Record<string, unknown>>,
): Promise<void> {
  for (const [name, value] of Object.entries(patch)) {
    if (value === undefined || state.provided.has(name)) {
      continue;
    }
    const entry = compiled.byName.get(name);
    if (!entry) {
      continue;
    }
    state.flags[name] = await resolveTypedFlagValue(entry, value);
    state.provided.add(name);
  }
}

export function finalizeCompiledFlags(
  compiled: CompiledFlags,
  state: FlagResolutionState,
): {
  readonly flags: Record<string, any>;
  readonly missingRequired: string[];
  readonly provided: Set<string>;
} {
  const missingRequired: string[] = [];

  for (const entry of compiled.entries) {
    if (state.provided.has(entry.name)) {
      continue;
    }
    if (entry.default !== undefined) {
      state.flags[entry.name] = evaluateDefault(entry.default);
    } else if (entry.required) {
      missingRequired.push(entry.name);
    } else {
      state.flags[entry.name] = implicitDefault(entry.kind);
    }
  }

  return {
    flags: state.flags,
    missingRequired,
    provided: state.provided,
  };
}

export async function validateFlagValue(
  compiled: CompiledFlags,
  name: string,
  value: unknown,
): Promise<ResolveValidationResult> {
  const entry = compiled.byName.get(name);
  if (!entry) {
    const error = new ValidationError(formatFlagName(name), value, [
      { message: `unknown option '${formatFlagName(name)}'` },
    ]);

    return { ok: false, message: error.issues[0].message, error };
  }
  try {
    const resolved = await resolveTypedFlagValue(entry, value);

    return { ok: true, value: resolved };
  } catch (err) {
    if (err instanceof ValidationError) {
      return {
        ok: false,
        message: err.issues[0]?.message ?? err.message,
        error: err,
      };
    }

    throw err;
  }
}

export function warnFlagDeprecations(
  compiled: CompiledFlags,
  provided: ReadonlySet<string>,
  warn: (message: string) => void,
): void {
  for (const name of provided) {
    const entry = compiled.byName.get(name);
    if (!entry?.deprecated) {
      continue;
    }
    const reason =
      typeof entry.deprecated === "string" ? `: ${entry.deprecated}` : "";
    warn(`Option '${entry.target}' is deprecated${reason}`);
  }
}

export function validateParsedFlags(
  compiled: CompiledFlags,
  knownFlagNames: readonly string[],
  parsed: {
    readonly unknown: Readonly<Record<string, unknown>>;
    readonly unknownFlags?: readonly string[];
    readonly missingValueFlags: readonly string[];
    readonly missingValueCandidates?: Readonly<Record<string, string>>;
    readonly invalidValues: readonly InvalidFlagValue[];
  },
  strictFlags = true,
): void {
  if (parsed.missingValueFlags.length > 0) {
    const hints: string[] = [];
    for (const flag of parsed.missingValueFlags) {
      const candidate = parsed.missingValueCandidates?.[flag];
      if (candidate) {
        const target =
          compiled.byName.get(flag)?.target ?? formatFlagName(flag);
        hints.push(
          `if '${candidate}' is intended as the value, pass it as '${target}=${candidate}'`,
        );
      }
    }

    throw new MissingFlagValueError(
      parsed.missingValueFlags,
      hints.length > 0 ? hints : undefined,
    );
  }

  if (strictFlags) {
    const unknownTokens =
      parsed.unknownFlags && parsed.unknownFlags.length > 0
        ? parsed.unknownFlags
        : Object.keys(parsed.unknown);
    if (unknownTokens.length > 0) {
      throw new UnknownFlagError(
        unknownTokens,
        buildUnknownFlagHints(unknownTokens, knownFlagNames),
      );
    }
  }

  const firstInvalid = parsed.invalidValues[0];
  if (firstInvalid) {
    const target =
      compiled.byName.get(firstInvalid.flag)?.target ??
      formatFlagName(firstInvalid.flag);

    throw new ValidationError(target, firstInvalid.value, [
      { message: firstInvalid.message },
    ]);
  }
}

export function validateMissingRequiredFlags(
  compiled: CompiledFlags,
  missingRequired: readonly string[],
): void {
  if (missingRequired.length > 0) {
    const hints: string[] = [];
    for (const name of missingRequired) {
      const entry = compiled.byName.get(name);
      if (entry?.env) {
        hints.push(`provide '${entry.target}' or set ${entry.env}`);
      }
    }

    throw new MissingRequiredFlagError(
      missingRequired,
      hints.length > 0 ? hints : undefined,
    );
  }
}

const formatBranchLabel = (
  branch: ConstraintBranch,
  byName: ReadonlyMap<string, CompiledFlagEntry>,
): string =>
  branch.flags
    .map((f) => `'${byName.get(f)?.target ?? formatFlagName(f)}'`)
    .join(" + ");

function collectConstraintEnvHints(
  flagNames: readonly string[],
  byName: ReadonlyMap<string, CompiledFlagEntry>,
  conjunction: "and" | "or" = "or",
): string[] {
  const envs: string[] = [];
  for (const name of flagNames) {
    const entry = byName.get(name);
    if (entry?.env && !envs.includes(entry.env)) {
      envs.push(entry.env);
    }
  }

  return envs.length > 0
    ? [`you can also set ${joinList(envs, conjunction)}`]
    : [];
}

export function validateFlagConstraints(
  constraints: readonly FlagConstraint[],
  provided: ReadonlySet<string>,
  byName: ReadonlyMap<string, CompiledFlagEntry>,
): void {
  for (const constraint of constraints) {
    const activeBranches = constraint.branches.filter((b) =>
      b.flags.some((f) => provided.has(f)),
    );

    if (constraint.kind === "exclusive" || constraint.kind === "oneOf") {
      if (activeBranches.length > 1) {
        const labels = activeBranches.map((b) => formatBranchLabel(b, byName));

        throw new ConstraintError(
          constraint.message ??
            `${joinList(labels, "and")} cannot be used together`,
          { hints: constraint.hints },
        );
      }

      if (constraint.kind === "oneOf" && activeBranches.length === 0) {
        const labels = constraint.branches.map((b) =>
          formatBranchLabel(b, byName),
        );
        const envHints = collectConstraintEnvHints(constraint.flags, byName);

        throw new ConstraintError(
          constraint.message ??
            `exactly one of ${joinList(labels, "or")} is required`,
          {
            hints:
              constraint.hints ?? (envHints.length > 0 ? envHints : undefined),
          },
        );
      }

      if (activeBranches.length === 1) {
        const active = activeBranches[0];
        const missingInBranch = active.requiredFlags.filter(
          (f) => !provided.has(f),
        );
        if (missingInBranch.length > 0) {
          const present = active.flags
            .filter((f) => provided.has(f))
            .map((f) => `'${byName.get(f)?.target ?? formatFlagName(f)}'`);
          const missing = missingInBranch.map(
            (f) => `'${byName.get(f)?.target ?? formatFlagName(f)}'`,
          );

          throw new ConstraintError(
            constraint.message ??
              `${joinList(present, "and")} requires ${joinList(missing, "and")}`,
            {
              hints:
                constraint.hints ??
                collectConstraintEnvHints(missingInBranch, byName, "and"),
            },
          );
        }
      }

      continue;
    }

    if (constraint.kind === "atLeastOne") {
      if (activeBranches.length === 0) {
        const labels = constraint.flags.map(
          (f) => `'${byName.get(f)?.target ?? formatFlagName(f)}'`,
        );
        const envHints = collectConstraintEnvHints(constraint.flags, byName);

        throw new ConstraintError(
          constraint.message ??
            (constraint.group
              ? `at least one option in '${constraint.group}' is required (${labels.join(", ")})`
              : `at least one of ${joinList(labels, "or")} is required`),
          {
            hints:
              constraint.hints ?? (envHints.length > 0 ? envHints : undefined),
          },
        );
      }

      continue;
    }

    if (
      constraint.kind === "together" &&
      activeBranches.length > 0 &&
      activeBranches.length < constraint.flags.length
    ) {
      const present = constraint.flags
        .filter((f) => provided.has(f))
        .map((f) => `'${byName.get(f)?.target ?? formatFlagName(f)}'`);
      const missingNames = constraint.flags.filter((f) => !provided.has(f));
      const missing = missingNames.map(
        (f) => `'${byName.get(f)?.target ?? formatFlagName(f)}'`,
      );
      const envHints = collectConstraintEnvHints(missingNames, byName, "and");

      throw new ConstraintError(
        constraint.message ??
          `${joinList(present, "and")} requires ${joinList(missing, "and")}`,
        {
          hints:
            constraint.hints ?? (envHints.length > 0 ? envHints : undefined),
        },
      );
    }
  }
}
