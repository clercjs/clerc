import type {
  ArgDefinitionValue,
  ContextualArgs,
  ExtractArgNames,
  InferCommandArgs,
} from "./args";
import { parseCommandSpec } from "./args";
import type { CheckInput } from "./check";
import type { CompletionOption } from "./complete";
import { InvalidSchemaError } from "./errors";
import type { FlagsGroupNode, FlagsInput, ValidateFlagsInput } from "./flags";
import { createFlagsGroup } from "./flags";
import type {
  EffectiveFlags,
  InferMiddlewaresState,
  Middleware,
} from "./middleware";
import type { StopParsingOption } from "./parser";
import type {
  CommandHandler,
  CommandMeta,
  ErrorHandler,
  ExampleInput,
  MetaAsyncGetter,
} from "./types";
import type { MaybeArray } from "./utils";
import { toArray } from "./utils";

const COMMAND_NODE: unique symbol = Symbol.for("clerc.command");
const COMMAND_ID: unique symbol = Symbol.for("clerc.commandId");

export type NonEmptySpec<S extends string> = S extends "" ? never : S;

export type CommandItem = Command | readonly CommandItem[];

export interface Command {
  readonly [COMMAND_NODE]: true;
  readonly [COMMAND_ID]: symbol;
  readonly spec: string;
  readonly name: string;
  readonly argTokens: readonly string[];
  readonly aliases?: MaybeArray<string>;
  readonly description?: string;
  readonly args?: Readonly<Record<string, ArgDefinitionValue>>;
  readonly flags?: FlagsInput;
  readonly use?: readonly Middleware<any, any>[];
  readonly check?: CheckInput<any, any>;
  readonly onError?: ErrorHandler<any, any>;
  readonly stopParsing?: StopParsingOption;
  readonly group?: string;
  readonly hidden?: boolean;
  readonly inheritGlobalFlags?: boolean;
  readonly deprecated?: boolean | string;
  readonly examples?: MetaAsyncGetter<readonly ExampleInput[]>;
  readonly notes?: MetaAsyncGetter<readonly string[]>;
  readonly complete?: CompletionOption<any, any>;
  readonly commands?: readonly Command[];
  readonly default?: Command;
  readonly run?: CommandHandler<any, any, any>;
  readonly meta?: CommandMeta;
  readonly builtin?: boolean;
}

export interface RunnableCommandOptions<
  TArgs extends Record<string, any>,
  TFlags,
  TState extends Record<string, any>,
> {
  readonly check?: CheckInput<TArgs, TFlags>;
  readonly stopParsing?: StopParsingOption;
  readonly deprecated?: boolean | string;
  readonly complete?: CompletionOption<TArgs, TFlags>;
  readonly default?: never;
  readonly run?: CommandHandler<TArgs, TFlags, TState>;
}

interface CommandSharedOptions<
  Use extends readonly Middleware<any, any>[],
  F extends FlagsInput,
> {
  readonly aliases?: MaybeArray<string>;
  readonly description?: string;
  readonly flags?: ValidateFlagsInput<F>;
  readonly use?: Use;
  readonly onError?: ErrorHandler<
    EffectiveFlags<Use, NoInfer<F>>,
    InferMiddlewaresState<Use>
  >;
  readonly hidden?: boolean;
  readonly builtin?: boolean;
  readonly inheritGlobalFlags?: boolean;
  readonly deprecated?: boolean | string;
  readonly examples?: MetaAsyncGetter<readonly ExampleInput[]>;
  readonly notes?: MetaAsyncGetter<readonly string[]>;
  readonly commands?: readonly CommandItem[];
  readonly meta?: CommandMeta;
}

export interface CommandOptions<
  Spec extends string = string,
  Args extends Partial<Record<ExtractArgNames<Spec>, any>> = {},
  Use extends readonly Middleware<any, any>[] = readonly [],
  F extends FlagsInput = {},
>
  extends
    CommandSharedOptions<Use, F>,
    RunnableCommandOptions<
      InferCommandArgs<Spec, NoInfer<Args>>,
      EffectiveFlags<Use, NoInfer<F>>,
      InferMiddlewaresState<Use>
    > {
  readonly args?: ContextualArgs<Spec, Args>;
}

export interface NamespaceCommandOptions<
  Use extends readonly Middleware<any, any>[] = readonly [],
  F extends FlagsInput = {},
> extends CommandSharedOptions<Use, F> {
  readonly args?: never;
  readonly check?: CheckInput<{}, EffectiveFlags<Use, NoInfer<F>>>;
  readonly complete?: CompletionOption<{}, EffectiveFlags<Use, NoInfer<F>>>;
  readonly default: Command;
  readonly run?: never;
}

export type CreateCommandInput = Omit<
  Command,
  typeof COMMAND_NODE | typeof COMMAND_ID
>;

export const createCommand = (
  input: CreateCommandInput,
  idLabel = input.name || "command",
): Command => ({
  [COMMAND_NODE]: true,
  [COMMAND_ID]: Symbol(idLabel),
  ...input,
});

export const isSameCommand = (a: Command, b?: Command): boolean =>
  a[COMMAND_ID] === b?.[COMMAND_ID];

const isCommand = (value: unknown): value is Command =>
  typeof value === "object" && value !== null && COMMAND_NODE in value;

export const flattenCommands = (items?: readonly CommandItem[]): Command[] =>
  items ? ((items as readonly unknown[]).flat(Infinity) as Command[]) : [];

export function command<
  Spec extends string,
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
>(spec: NonEmptySpec<Spec>, options: NamespaceCommandOptions<Use, F>): Command;
export function command<
  Spec extends string,
  Args extends Partial<Record<ExtractArgNames<Spec>, any>> = {},
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
>(
  spec: NonEmptySpec<Spec>,
  options: CommandOptions<Spec, Args, Use, F>,
): Command;
export function command(
  spec: string,
  opts: CommandSharedOptions<any, any> &
    Partial<Omit<RunnableCommandOptions<any, any, any>, "default">> & {
      readonly args?: Readonly<Record<string, ArgDefinitionValue>>;
      readonly default?: Command;
    } = {},
): Command {
  const parsed = parseCommandSpec(spec);
  if (!parsed.name) {
    throw new InvalidSchemaError(
      `command spec "${spec}" must include a command name; pass positional arguments directly to cli(spec, options) for a root command.`,
    );
  }
  if (opts.run && opts.default) {
    throw new InvalidSchemaError(
      'Cannot specify both "run" and "default" on the same command.',
    );
  }
  if (opts.default && parsed.argTokens.length > 0) {
    throw new InvalidSchemaError(
      'Namespace command with "default" cannot declare positional arguments in its own signature.',
    );
  }

  return createCommand(
    {
      ...opts,
      spec: spec.trim(),
      name: parsed.name,
      argTokens: parsed.argTokens,
      commands: opts.commands ? flattenCommands(opts.commands) : undefined,
    },
    parsed.name,
  );
}

export function use(
  middlewares: MaybeArray<Middleware<any, any>>,
  commands: CommandItem,
): Command[] {
  const mwList = toArray(middlewares);
  const flat = flattenCommands(toArray(commands));

  return mwList.length === 0
    ? flat
    : flat.map((cmd) => ({
        ...cmd,
        use: cmd.use ? [...mwList, ...cmd.use] : mwList,
      }));
}

function containsCommand(value: unknown): boolean {
  if (isCommand(value)) {
    return true;
  }

  return Array.isArray(value) && value.some(containsCommand);
}

export function group(title: string, commands: CommandItem): Command[];
export function group<const F extends FlagsInput>(
  title: string,
  flags: ValidateFlagsInput<F>,
): FlagsGroupNode<F>;
export function group(
  title: string,
  target: CommandItem | FlagsInput,
): Command[] | FlagsGroupNode {
  if (!title.trim()) {
    throw new InvalidSchemaError("Group title cannot be empty.");
  }

  if (
    containsCommand(target) ||
    (Array.isArray(target) && target.length === 0)
  ) {
    return flattenCommands(toArray(target as CommandItem)).map((cmd) =>
      cmd.group ? cmd : { ...cmd, group: title },
    );
  }

  return createFlagsGroup(title, target as FlagsInput);
}
