import type { ThemeStyleMap } from "@clerc/theme";
import type { LoggerOptions } from "@clerc/ui";

import type {
  ArgDefinitionValue,
  ContextualArgs,
  ExtractArgNames,
  InferCommandArgs,
} from "./args";
import { parseCommandSpec } from "./args";
import type { CheckInput } from "./check";
import type {
  Command,
  CommandItem,
  NonEmptySpec,
  RunnableCommandOptions,
} from "./command";
import { createCommand, flattenCommands } from "./command";
import { InvalidSchemaError } from "./errors";
import { CliRunner } from "./execute";
import type { FlagsInput, ValidateFlagsInput } from "./flags";
import type { HelpSectionRenderers } from "./help/renderer";
import type {
  EffectiveFlags,
  InferMiddlewaresState,
  Middleware,
} from "./middleware";
import type {
  CliMeta,
  CliModel,
  CommandMeta,
  ErrorHandler,
  ExampleInput,
  InvokeInput,
  MetaAsyncGetter,
  RunOptions,
  RunResult,
} from "./types";

export interface HelpOptions {
  readonly command?: boolean;
  readonly header?: MetaAsyncGetter<string | undefined | void>;
  readonly footer?: MetaAsyncGetter<string | undefined | void>;
  readonly sections?: Partial<HelpSectionRenderers>;
  readonly render?: (
    model: CliModel,
    commandPath?: readonly string[],
  ) => string | Promise<string>;
}

interface CliBaseOptions<
  Use extends readonly Middleware<any, any>[],
  F extends FlagsInput,
> {
  readonly name?: string;
  readonly version?: string;
  readonly description?: string;
  readonly examples?: MetaAsyncGetter<readonly ExampleInput[]>;
  readonly notes?: MetaAsyncGetter<readonly string[]>;
  readonly help?: boolean | HelpOptions;
  readonly strictFlags?: boolean;
  readonly theme?: Partial<ThemeStyleMap>;
  readonly logger?: LoggerOptions;
  readonly use?: Use;
  readonly flags?: ValidateFlagsInput<F>;
  readonly onError?: ErrorHandler<
    EffectiveFlags<Use, NoInfer<F>>,
    InferMiddlewaresState<Use>
  >;
  readonly commands?: readonly CommandItem[];
}

export interface CliOptions<
  Use extends readonly Middleware<any, any>[] = readonly [],
  F extends FlagsInput = {},
>
  extends
    CliBaseOptions<Use, F>,
    RunnableCommandOptions<
      {},
      EffectiveFlags<Use, NoInfer<F>>,
      InferMiddlewaresState<Use>
    > {
  readonly meta?: CommandMeta;
}

export interface CliWithDefaultOptions<
  Use extends readonly Middleware<any, any>[] = readonly [],
  F extends FlagsInput = {},
> extends CliBaseOptions<Use, F> {
  readonly check?: CheckInput<{}, EffectiveFlags<Use, NoInfer<F>>>;
  readonly default: Command;
  readonly run?: never;
}

export interface SingleCommandCliOptions<
  Spec extends string = string,
  Args extends Partial<Record<ExtractArgNames<Spec>, any>> = {},
  Use extends readonly Middleware<any, any>[] = readonly [],
  F extends FlagsInput = {},
>
  extends
    CliBaseOptions<Use, F>,
    RunnableCommandOptions<
      InferCommandArgs<Spec, NoInfer<Args>>,
      EffectiveFlags<Use, NoInfer<F>>,
      InferMiddlewaresState<Use>
    > {
  readonly args?: ContextualArgs<Spec, Args>;
  readonly meta?: CommandMeta;
}

export interface Cli {
  readonly run: (
    argv?: readonly string[],
    options?: RunOptions,
  ) => Promise<RunResult>;
  readonly invoke: (
    input: InvokeInput,
    options?: RunOptions,
  ) => Promise<RunResult>;
  readonly toArgv: (input: InvokeInput) => string[];
  readonly runMain: (
    argv?: readonly string[],
    options?: RunOptions,
  ) => Promise<RunResult>;
  readonly buildModel: () => CliModel;
}

type AnyCliOptions = CliBaseOptions<any, any> &
  Partial<Omit<RunnableCommandOptions<any, any, any>, "default">> & {
    readonly args?: Readonly<Record<string, ArgDefinitionValue>>;
    readonly meta?: CommandMeta;
    readonly default?: Command;
  };

export function cli<
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
>(options: CliWithDefaultOptions<Use, F>): Cli;
export function cli<
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
>(options?: CliOptions<Use, F>): Cli;
export function cli<
  Spec extends string,
  Args extends Partial<Record<ExtractArgNames<Spec>, any>> = {},
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
>(
  spec: NonEmptySpec<Spec>,
  options: SingleCommandCliOptions<Spec, Args, Use, F>,
): Cli;
export function cli(
  specOrOptions?: string | AnyCliOptions,
  maybeOptions?: AnyCliOptions,
): Cli {
  const hasSpec = typeof specOrOptions === "string";
  const opts: AnyCliOptions = (hasSpec ? maybeOptions : specOrOptions) ?? {};

  if (opts.name !== undefined && !String(opts.name).trim()) {
    throw new InvalidSchemaError("CLI name is required");
  }
  if (opts.run && opts.default) {
    throw new InvalidSchemaError(
      'Cannot specify both "run" and "default" on cli().',
    );
  }

  let argTokens: readonly string[] = [];
  if (hasSpec) {
    const parsedSpec = parseCommandSpec(specOrOptions);
    if (parsedSpec.name !== "") {
      throw new InvalidSchemaError(
        `cli(spec, options) signature "${specOrOptions}" can only declare positional arguments (e.g. "[files...]"); use command() inside commands: [...] for named subcommands.`,
      );
    }
    argTokens = parsedSpec.argTokens;
  }

  const meta: CliMeta = {
    name: opts.name?.trim() ?? "cli",
    description: opts.description ?? "",
    version: opts.version ?? "",
    examples: opts.examples,
    notes: opts.notes,
  };
  const helpOptions: false | HelpOptions =
    opts.help === false
      ? false
      : typeof opts.help === "object"
        ? opts.help
        : {};
  const hasRootCommand =
    hasSpec ||
    Boolean(opts.run) ||
    opts.stopParsing !== undefined ||
    opts.deprecated !== undefined ||
    opts.complete !== undefined ||
    opts.meta !== undefined;
  const rootCommand = hasRootCommand
    ? createCommand(
        {
          spec: hasSpec ? specOrOptions.trim() : "",
          name: "",
          argTokens,
          description: meta.description || undefined,
          args: opts.args,
          stopParsing: opts.stopParsing,
          deprecated: opts.deprecated,
          complete: opts.complete,
          run: opts.run,
          meta: opts.meta,
        },
        "cli:root",
      )
    : undefined;

  return new CliRunner(
    {
      meta,
      helpOptions,
      use: opts.use,
      flags: opts.flags,
      check: opts.check,
      onError: opts.onError,
      rootCommand,
      commands: flattenCommands(opts.commands),
      defaultCommand: opts.default,
    },
    opts.strictFlags ?? true,
    opts.theme,
    opts.logger,
  );
}
