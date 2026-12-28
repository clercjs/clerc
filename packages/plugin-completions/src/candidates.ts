import type {
  CliModel,
  CommandNode,
  CompletionCandidate,
  CompletionItem,
  CompletionResult,
  CompletionSpec,
} from "clerc";

import { ShellCompDirective } from "./directives";

export interface ResolvedCompletions {
  readonly candidates: readonly CompletionCandidate[];
  readonly directive: number;
}

export const EMPTY_COMPLETIONS: ResolvedCompletions = {
  candidates: [],
  directive: ShellCompDirective.NoFileComp,
};

export const sanitizeCandidateValue = (value: string): string =>
  value.replace(/[\r\n\t]+/g, "");

export const sanitizeDescription = (description?: string): string =>
  description ? description.replace(/[\r\n\t]+/g, " ").trim() : "";

export const resolveTargetNode = (node: CommandNode): CommandNode =>
  !node.command?.run && node.defaultChild ? node.defaultChild : node;

export const collectVisibleSubcommands = (
  model: CliModel,
  node: CommandNode,
): CompletionCandidate[] =>
  model.tree
    .listVisibleChildren(node)
    .filter((child) => child.command?.complete !== false)
    .map((child) => ({
      value: child.name,
      description: sanitizeDescription(child.command?.description),
    }));

export const collectVisibleAliases = (
  node: CommandNode,
): CompletionCandidate[] =>
  [...node.aliasIndex]
    .filter(
      ([, aliasNode]) =>
        !aliasNode.command?.hidden && aliasNode.command?.complete !== false,
    )
    .map(([alias, aliasNode]) => ({
      value: alias,
      description: sanitizeDescription(aliasNode.command?.description),
    }));

const toCandidate = (item: CompletionItem): CompletionCandidate =>
  typeof item === "string"
    ? { value: item }
    : { value: item.value, description: item.description };

export function filterAndDedupe(
  items: readonly CompletionCandidate[],
  prefix: string,
): readonly CompletionCandidate[] {
  const seen = new Set<string>();
  const filtered: CompletionCandidate[] = [];
  for (const item of items) {
    if (!item.value.startsWith(prefix) || seen.has(item.value)) {
      continue;
    }
    seen.add(item.value);
    filtered.push(item);
  }

  return filtered;
}

export function normalizeResult(
  result: CompletionResult,
  current: string,
): ResolvedCompletions {
  if (!result) {
    return EMPTY_COMPLETIONS;
  }
  if (Array.isArray(result)) {
    return {
      candidates: filterAndDedupe(result.map(toCandidate), current),
      directive: ShellCompDirective.NoFileComp,
    };
  }

  const spec = result as CompletionSpec;
  switch (spec.kind) {
    case "file": {
      return spec.extensions && spec.extensions.length > 0
        ? {
            candidates: spec.extensions.map((ext) => ({
              value: ext.replace(/^\./, ""),
            })),
            directive: ShellCompDirective.FilterFileExt,
          }
        : { candidates: [], directive: ShellCompDirective.Default };
    }
    case "dir": {
      return { candidates: [], directive: ShellCompDirective.FilterDirs };
    }
    case "list": {
      let directive: number = spec.allowFiles
        ? ShellCompDirective.Default
        : ShellCompDirective.NoFileComp;
      if (spec.noSpace) {
        directive |= ShellCompDirective.NoSpace;
      }
      if (spec.keepOrder) {
        directive |= ShellCompDirective.KeepOrder;
      }

      return {
        candidates: filterAndDedupe(spec.items.map(toCandidate), current),
        directive,
      };
    }
  }
}

export interface FlagCandidateInput {
  readonly target: string;
  readonly aliases: readonly string[];
  readonly short?: string;
  readonly negatable: boolean;
  readonly defaultTrue: boolean;
  readonly description: string;
}

export interface FlagCandidates {
  readonly longItems: readonly {
    readonly value: string;
    readonly description: string;
  }[];
  readonly lazyNeg?: { readonly value: string; readonly description: string };
  readonly shortItem?: { readonly value: string; readonly description: string };
}

export function collectFlagCandidates(
  flag: FlagCandidateInput,
): FlagCandidates {
  const longItems = [
    { value: flag.target, description: flag.description },
    ...flag.aliases.map((alias) => ({
      value: `--${alias}`,
      description: flag.description,
    })),
  ];
  const negCandidate = flag.negatable
    ? { value: `--no-${flag.target.slice(2)}`, description: flag.description }
    : undefined;
  if (negCandidate && flag.defaultTrue) {
    longItems.push(negCandidate);
  }

  return {
    longItems,
    lazyNeg: negCandidate && !flag.defaultTrue ? negCandidate : undefined,
    shortItem: flag.short
      ? { value: `-${flag.short}`, description: flag.description }
      : undefined,
  };
}
