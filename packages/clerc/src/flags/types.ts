import type { CompletionOption } from "../complete";
import type { ArgvFlagSpec } from "../parser";
import type {
  ArrayConstraintOptions,
  CounterSchema,
  DefaultValue,
  FlagKind,
  InferSingleType,
  SingleType,
  TypeConverter,
  UnwrapDefault,
} from "../schema";
import type { GroupDefinition } from "../types";
import type { IsAny, MaybeArray, Mutable, Prettify } from "../utils";
import type {
  ContextualOptionValue,
  InferOptionDefault,
} from "../value-pipeline";

export type { ArrayConstraintOptions };
export interface FlagCustomMeta {}
export type FlagMeta = FlagCustomMeta & Record<string, unknown>;

export const FLAGS_NODE: unique symbol = Symbol.for("clerc.flags");

declare const FLAGS_OUT: unique symbol;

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
  readonly branches: readonly FlagsInput[];
  readonly options?: ConstraintOptions;
  readonly message: (message: string) => FlagsConstraintNode<Out>;
  readonly hints: (...hints: readonly string[]) => FlagsConstraintNode<Out>;
  readonly [FLAGS_OUT]?: Out;
}

export type FlagsInput =
  | FlagsDefinition
  | FlagsGroupNode
  | FlagsConstraintNode
  | readonly FlagsInput[];

type ContextualFlagValue<V> = ContextualOptionValue<
  V,
  FlagOptions,
  FlagDefinitionValue
>;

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

export interface CompiledFlagEntry extends FlagDescriptor {
  readonly convert?: TypeConverter;
}

export interface CompiledFlags {
  readonly entries: readonly CompiledFlagEntry[];
  readonly byName: ReadonlyMap<string, CompiledFlagEntry>;
  readonly specs: readonly ArgvFlagSpec[];
  readonly knownNames: readonly string[];
}

export interface CompiledFlagSet {
  readonly flags: CompiledFlags;
  readonly constraints: readonly FlagConstraint[];
  readonly groups: readonly GroupDefinition[];
  readonly declaredNames: ReadonlySet<string>;
}

export interface FlagResolutionState {
  readonly flags: Record<string, unknown>;
  readonly provided: Set<string>;
}

type InferMode = "active" | "inactive";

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
      ? IsAny<Type>
      : false;

type IsBooleanConstructor<T> = [T] extends [BooleanConstructor]
  ? [BooleanConstructor] extends [T]
    ? true
    : false
  : false;

type InferSingleFlag<
  T extends FlagDefinitionValue,
  Mode extends InferMode = "active",
> =
  IsTypeAny<T> extends true
    ? any
    : T extends CounterSchema | { readonly type: CounterSchema }
      ? number
      : T extends { readonly type: infer Item; readonly multiple: true }
        ? InferSingleType<Item>[]
        : Mode extends "inactive"
          ? InferOptionDefault<
              T,
              IsBooleanConstructor<
                T extends { readonly type: infer Item } ? Item : T
              > extends true
                ? false
                : undefined
            >
          : T extends { readonly type: infer Item }
            ? | InferSingleType<Item>
              | InferFlagImplicitValue<T>
              | InferOptionDefault<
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

export type InferFlags<
  T extends Record<string, any>,
  Mode extends InferMode = "active",
> = Prettify<{
  -readonly [K in keyof T]: T[K] extends FlagDefinitionValue
    ? InferSingleFlag<T[K], Mode>
    : never;
}>;

type DistributePrettify<T> = T extends unknown ? Prettify<Mutable<T>> : never;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;
type KnownKeys<T> = T extends unknown
  ? string extends keyof T
    ? never
    : keyof T
  : never;

export type MergeFlagsTypes<Base, Next> = DistributePrettify<
  DistributiveOmit<Base, KnownKeys<Next>> & Next
>;

type MergeFlagsTuple<
  Items extends readonly unknown[],
  Mode extends InferMode = "active",
  Acc = {},
> = Items extends readonly [infer Head, ...infer Tail]
  ? MergeFlagsTuple<
      Tail,
      Mode,
      MergeFlagsTypes<Acc, InferFlagsInput<Head, Mode>>
    >
  : Acc;

export type InferFlagsInput<F, Mode extends InferMode = "active"> =
  F extends FlagsConstraintNode<infer Out>
    ? Mode extends "inactive"
      ? InactiveFlags<Out>
      : Out
    : F extends FlagsGroupNode<infer Inner>
      ? InferFlagsInput<Inner, Mode>
      : F extends readonly unknown[]
        ? MergeFlagsTuple<F, Mode>
        : F extends Record<string, any>
          ? InferFlags<F, Mode>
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

type InactiveFlagValue<V> = [V] extends [boolean]
  ? false
  : [V] extends [readonly unknown[]]
    ? V
    : [V] extends [number]
      ? number
      : undefined;

type InactiveFlags<T> = {
  -readonly [K in AllKeys<T>]: InactiveFlagValue<PropType<T, K>>;
};
type PresentFlags<T> = {
  -readonly [K in AllKeys<T>]: Exclude<PropType<T, K>, undefined>;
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

type InferBranchUnion<
  Branches extends readonly unknown[],
  AllowEmpty extends boolean,
  Base = MergeFlagsTuple<Branches, "inactive">,
> = DistributePrettify<
  | BranchConstituents<RawBranches<Branches>, Base>
  | (AllowEmpty extends true ? Base : never)
>;

export type InferOneOfTuple<Branches extends readonly unknown[]> =
  InferBranchUnion<Branches, false>;
export type InferExclusiveTuple<Branches extends readonly unknown[]> =
  InferBranchUnion<Branches, true>;
export type InferTogether<F> = DistributePrettify<
  PresentFlags<InferFlagsInput<F>> | InferFlagsInput<F, "inactive">
>;
