import type { Terminal } from "@clerc/terminal";

import type { CommandNode } from "./command-tree";
import type { CliModel } from "./types";

export interface CompletionCandidate {
  readonly value: string;
  readonly description?: string;
}

export type CompletionItem = string | CompletionCandidate;

export interface CompleteListOptions {
  readonly allowFiles?: boolean;
  readonly noSpace?: boolean;
  readonly keepOrder?: boolean;
}

export interface CompleteFileOptions {
  readonly extensions?: readonly string[];
}

export interface ListCompletionSpec extends CompleteListOptions {
  readonly kind: "list";
  readonly items: readonly CompletionItem[];
}

export interface FileCompletionSpec extends CompleteFileOptions {
  readonly kind: "file";
}

export interface DirCompletionSpec {
  readonly kind: "dir";
}

export type CompletionSpec =
  ListCompletionSpec | FileCompletionSpec | DirCompletionSpec;

export type CompletionResult =
  readonly CompletionItem[] | CompletionSpec | false | void;

export interface CompletionContext<
  Args extends Record<string, any> = Record<string, any>,
  Flags = Record<string, any>,
> {
  readonly current: string;
  readonly words: readonly string[];
  readonly rawWords: readonly string[];
  readonly argIndex?: number;
  readonly args: Partial<Args>;
  readonly flags: Partial<Flags>;
  readonly node: CommandNode;
  readonly model: CliModel;
  readonly terminal: Terminal;
}

export type CompletionHandler<
  Args extends Record<string, any> = Record<string, any>,
  Flags = Record<string, any>,
> = (
  ctx: CompletionContext<Args, Flags>,
) => CompletionResult | Promise<CompletionResult>;

export type CompletionOption<
  Args extends Record<string, any> = Record<string, any>,
  Flags = Record<string, any>,
> =
  | false
  | readonly CompletionItem[]
  | CompletionSpec
  | CompletionHandler<Args, Flags>;

function file(options?: CompleteFileOptions): FileCompletionSpec;
function file(
  ...extensions: readonly [string, ...string[]]
): FileCompletionSpec;
function file(
  first?: string | CompleteFileOptions,
  ...rest: readonly string[]
): FileCompletionSpec {
  if (typeof first === "string") {
    return { kind: "file", extensions: [first, ...rest] };
  }

  return first?.extensions && first.extensions.length > 0
    ? { kind: "file", extensions: first.extensions }
    : { kind: "file" };
}

export const Complete = {
  list: (
    items: readonly CompletionItem[],
    options?: CompleteListOptions,
  ): ListCompletionSpec => ({
    kind: "list",
    items,
    ...options,
  }),
  file,
  dir: (): DirCompletionSpec => ({ kind: "dir" }),
  none: false as const,
} as const;
