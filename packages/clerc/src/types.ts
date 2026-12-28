import type { Terminal } from "@clerc/terminal";
import type { ThemeStyleMap } from "@clerc/theme";
import type { Logger, LoggerOptions } from "@clerc/ui";

import type { Command } from "./command";
import type { CommandTree } from "./command-tree";
import type { FlagDescriptor } from "./flags";
import type { RawInputType } from "./parser";
import type { MaybeAsyncGetter, Prettify } from "./utils";

export interface CommandCustomMeta {}
export interface CustomState {}

export type CommandMeta = CommandCustomMeta & Record<string, unknown>;

export type State<TState extends Record<string, any> = {}> = Prettify<
  CustomState & TState
>;

export interface GroupDefinition {
  readonly key: string;
  readonly title: string;
}

export type ExampleInput =
  string | readonly [command: string, description?: string];

export type MetaAsyncGetter<T> = MaybeAsyncGetter<T, CliMeta>;

export interface CliMeta {
  readonly name: string;
  readonly description: string;
  readonly version: string;
  readonly examples?: MetaAsyncGetter<readonly ExampleInput[]>;
  readonly notes?: MetaAsyncGetter<readonly string[]>;
}

export interface CliModel {
  readonly meta: CliMeta;
  readonly tree: CommandTree;
  readonly globalFlags: readonly FlagDescriptor[];
  readonly groups: {
    readonly commands: readonly GroupDefinition[];
    readonly flags: readonly GroupDefinition[];
  };
}

export interface HelpHelper {
  readonly render: (commandPath?: readonly string[]) => Promise<string>;
  readonly print: (commandPath?: readonly string[]) => Promise<void>;
}

export interface RawParseContext {
  readonly argv: readonly string[];
  readonly unknown: Record<string, RawInputType>;
  readonly doubleDash: readonly string[];
}

export interface BaseContext {
  readonly model: CliModel;
  readonly terminal: Terminal;
  readonly log: Logger;
  readonly help: HelpHelper;
  readonly run: (
    argv: readonly string[],
    options?: RunOptions,
  ) => Promise<RunResult>;
  readonly invoke: (
    input: InvokeInput,
    options?: RunOptions,
  ) => Promise<RunResult>;
  readonly exit: (code?: number) => never;
  readonly commandPath: readonly string[];
  readonly raw: RawParseContext;
}

export interface CliContext<
  TFlags = Record<string, any>,
  TState extends Record<string, any> = {},
> extends BaseContext {
  readonly command?: Command;
  readonly calledAs?: string;
  readonly args: Record<string, any>;
  readonly flags: Partial<TFlags> & Record<string, any>;
  readonly state: Partial<State<TState>>;
}

export interface CommandContext<
  TArgs extends Record<string, any> = Record<string, any>,
  TFlags = Record<string, any>,
  TState extends Record<string, any> = {},
> extends BaseContext {
  readonly command: Command;
  readonly calledAs: string;
  readonly args: TArgs;
  readonly flags: TFlags;
  readonly state: State<TState>;
}

export type CommandHandler<
  TArgs extends Record<string, any> = Record<string, any>,
  TFlags = Record<string, any>,
  TState extends Record<string, any> = {},
> = (ctx: CommandContext<TArgs, TFlags, TState>) => void | Promise<void>;

export type ErrorHandler<
  TFlags = Record<string, any>,
  TState extends Record<string, any> = {},
> = (
  error: unknown,
  ctx: CliContext<TFlags, TState>,
) => boolean | void | Promise<boolean | void>;

export interface InvokeInput {
  /**
   * Canonical command path segments (`[]` for the root command).
   */
  readonly commandPath: readonly string[];
  /**
   * Positional argument values keyed by camelCase argument name (covers both
   * main and post-`--` arguments declared in the command signature).
   */
  readonly args?: Readonly<Record<string, unknown>>;
  /**
   * Flag values keyed by camelCase flag name, validated directly without
   * `argv[]` string round-tripping. Pass `IMPLICIT_FLAG_VALUE` for an
   * optional-value flag invoked without an explicit value.
   */
  readonly flags?: Readonly<Record<string, unknown>>;
  /**
   * Raw passthrough tokens exposed on `ctx.raw.doubleDash`.
   */
  readonly doubleDash?: readonly string[];
}

export interface RunOptions {
  readonly terminal?: Terminal;
  readonly theme?: Partial<ThemeStyleMap>;
  readonly logger?: LoggerOptions;
  /**
   * When true, rethrows unhandled errors instead of rendering diagnostics to
   * stderr. Useful in tests asserting on thrown error instances.
   *
   * @default false
   */
  readonly throwOnError?: boolean;
}

export interface RunResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly error?: unknown;
}
