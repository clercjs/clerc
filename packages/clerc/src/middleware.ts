import type { ArgDescriptor } from "./args";
import type { CheckInput } from "./check";
import type { Command } from "./command";
import type { CommandNode } from "./command-tree";
import type { ValidationError } from "./errors";
import { InvalidSchemaError } from "./errors";
import type {
  FlagDescriptor,
  FlagsInput,
  InferFlagsInput,
  MergeFlagsTypes,
  ValidateFlagsInput,
} from "./flags";
import type { BaseContext, ErrorHandler, State } from "./types";
import type { Prettify } from "./utils";

declare const MIDDLEWARE_PHANTOM: unique symbol;

export type MiddlewareNext = () => Promise<void>;

export interface MiddlewareContext<
  TFlags = Record<string, any>,
  TState extends Record<string, any> = {},
> extends BaseContext {
  readonly command: Command;
  readonly calledAs: string;
  readonly args: Record<string, any>;
  readonly flags: TFlags;
  readonly state: State<TState>;
}

export type ResolveValidationResult =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false;
      readonly message: string;
      readonly error: ValidationError;
    };

export interface ResolveContext<TFlags = Record<string, any>> extends Pick<
  BaseContext,
  "model" | "terminal" | "log" | "exit" | "commandPath" | "raw"
> {
  readonly node: CommandNode;
  readonly command: Command;
  readonly flags: Partial<TFlags> & Record<string, any>;
  readonly args: Record<string, any>;
  readonly provided: {
    readonly flags: ReadonlySet<string>;
    readonly args: ReadonlySet<string>;
  };
  readonly descriptors: {
    readonly flags: readonly FlagDescriptor[];
    readonly args: readonly ArgDescriptor[];
  };
  readonly missing: {
    readonly flags: readonly FlagDescriptor[];
    readonly args: readonly ArgDescriptor[];
  };
  readonly validateFlag: (
    name: string,
    value: unknown,
  ) => Promise<ResolveValidationResult>;
  readonly validateArg: (
    name: string,
    value: unknown,
  ) => Promise<ResolveValidationResult>;
}

export interface ResolveResult {
  readonly flags?: Readonly<Record<string, unknown>>;
  readonly args?: Readonly<Record<string, unknown>>;
}

export type ResolveFn<TFlags = Record<string, any>> = (
  ctx: ResolveContext<TFlags>,
) => ResolveResult | void | Promise<ResolveResult | void>;

export type MiddlewareFn<
  TFlags = {},
  TState extends Record<string, any> = {},
> = (
  ctx: MiddlewareContext<TFlags, TState>,
  next: MiddlewareNext,
) => void | Promise<void>;

export interface Middleware<
  TFlags = {},
  TState extends Record<string, any> = {},
> {
  readonly use?: readonly Middleware<any, any>[];
  readonly flags?: FlagsInput;
  readonly resolve?: ResolveFn<any>;
  readonly check?: CheckInput<any, any>;
  readonly onError?: ErrorHandler<any, any>;
  readonly setup?: (ctx: MiddlewareContext<any, any>) => unknown;
  readonly run?: MiddlewareFn<any, any>;
  readonly [MIDDLEWARE_PHANTOM]?: readonly [TFlags, TState];
}

export type InferMiddlewareFlags<M> =
  M extends Middleware<infer F, any> ? F : {};

export type InferMiddlewareState<M> =
  M extends Middleware<any, infer S> ? S : {};

export type InferMiddlewaresFlags<
  List extends readonly Middleware<any, any>[],
  Acc = {},
> = List extends readonly [
  infer Head,
  ...infer Tail extends readonly Middleware<any, any>[],
]
  ? InferMiddlewaresFlags<
      Tail,
      MergeFlagsTypes<Acc, InferMiddlewareFlags<Head>>
    >
  : Acc;

export type InferMiddlewaresState<
  List extends readonly Middleware<any, any>[],
  Acc extends Record<string, any> = {},
> = List extends readonly [
  infer Head,
  ...infer Tail extends readonly Middleware<any, any>[],
]
  ? InferMiddlewaresState<Tail, Acc & InferMiddlewareState<Head>>
  : Prettify<Acc>;

export type EffectiveFlags<
  Use extends readonly Middleware<any, any>[],
  F extends FlagsInput,
> = MergeFlagsTypes<InferMiddlewaresFlags<Use>, InferFlagsInput<F>>;

type NormalizeSetupState<R> =
  Awaited<R> extends Record<string, any> ? Awaited<R> : {};

type MiddlewareState<
  Use extends readonly Middleware<any, any>[],
  SetupReturn,
> = InferMiddlewaresState<Use> & NormalizeSetupState<NoInfer<SetupReturn>>;

export interface MiddlewareOptions<
  Use extends readonly Middleware<any, any>[] = readonly [],
  F extends FlagsInput = {},
  SetupReturn = void,
> {
  readonly use?: Use;
  readonly flags?: ValidateFlagsInput<F>;
  readonly resolve?: ResolveFn<EffectiveFlags<Use, NoInfer<F>>>;
  readonly check?: CheckInput<
    Record<string, any>,
    EffectiveFlags<Use, NoInfer<F>>
  >;
  readonly onError?: ErrorHandler<
    EffectiveFlags<Use, NoInfer<F>>,
    MiddlewareState<Use, SetupReturn>
  >;
  readonly setup?: (
    ctx: MiddlewareContext<
      EffectiveFlags<Use, NoInfer<F>>,
      InferMiddlewaresState<Use>
    >,
  ) => SetupReturn;
  readonly run?: MiddlewareFn<
    EffectiveFlags<Use, NoInfer<F>>,
    MiddlewareState<Use, SetupReturn>
  >;
}

export function middleware(fn: MiddlewareFn): Middleware;
export function middleware<
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
  SetupReturn = void,
>(
  options: MiddlewareOptions<Use, F, SetupReturn>,
): Middleware<
  EffectiveFlags<Use, F>,
  Prettify<InferMiddlewaresState<Use> & NormalizeSetupState<SetupReturn>>
>;
export function middleware(
  input: MiddlewareFn<any, any> | MiddlewareOptions<any, any, any>,
): Middleware<any, any> {
  return typeof input === "function"
    ? { run: input }
    : { ...input, flags: input.flags as FlagsInput | undefined };
}

export function expandMiddlewares(
  list: readonly Middleware<any, any>[],
): Middleware<any, any>[] {
  const seen = new Set<Middleware<any, any>>();
  const visiting = new Set<Middleware<any, any>>();
  const out: Middleware<any, any>[] = [];

  function visit(mw: Middleware<any, any>): void {
    if (seen.has(mw)) {
      return;
    }
    if (visiting.has(mw)) {
      throw new InvalidSchemaError(
        "Cyclic middleware dependency detected in 'use'.",
      );
    }
    visiting.add(mw);
    if (mw.use) {
      for (const dep of mw.use) {
        visit(dep);
      }
    }
    visiting.delete(mw);
    seen.add(mw);
    out.push(mw);
  }

  for (const mw of list) {
    visit(mw);
  }

  return out;
}
