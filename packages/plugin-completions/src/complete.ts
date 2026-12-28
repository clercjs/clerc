import type {
  CliModel,
  CompletionCandidate,
  CompletionContext,
  CompletionOption,
  FlagConstraint,
  Terminal,
} from "clerc";
import { createMemoryTerminal } from "clerc";
import type {
  ArgDescriptor,
  ArgvParseResult,
  ArgvParser,
  CommandNode,
  FlagDescriptor,
} from "clerc/tooling";
import {
  DOUBLE_DASH,
  IMPLICIT_FLAG_VALUE,
  createArgvParser,
  evaluateDefault,
  extractStringEnum,
  flagToArgvSpec,
  getCommandFlags,
  parseBooleanLiteral,
  parseCounterLiteral,
} from "clerc/tooling";

import type { ResolvedCompletions } from "./candidates";
import {
  EMPTY_COMPLETIONS,
  collectFlagCandidates,
  collectVisibleAliases,
  collectVisibleSubcommands,
  filterAndDedupe,
  normalizeResult,
  resolveTargetNode,
  sanitizeCandidateValue,
  sanitizeDescription,
} from "./candidates";
import { ShellCompDirective } from "./directives";

export type { ResolvedCompletions };

export interface ResolveCompletionsOptions {
  readonly terminal?: Terminal;
}

const isFileFilterDirective = (directive: number): boolean =>
  (directive &
    (ShellCompDirective.FilterFileExt | ShellCompDirective.FilterDirs)) !==
  0;

function resolveCommandPath(
  model: CliModel,
  priorTokens: readonly string[],
): { readonly node: CommandNode; readonly remainingPrior: readonly string[] } {
  let node: CommandNode = model.tree.root;
  const matchedIndices = new Set<number>();
  let startIndex = 0;

  while (startIndex < priorTokens.length) {
    const scanner = createArgvParser(
      getCommandFlags(model, resolveTargetNode(node), {
        includeBuiltins: true,
      }).map(flagToArgvSpec),
    );
    const { token, index } = scanner.nextPositional(priorTokens, startIndex);
    const child =
      token === undefined
        ? undefined
        : (node.children.get(token) ?? node.aliasIndex.get(token));
    if (!child) {
      break;
    }
    node = child;
    matchedIndices.add(index);
    startIndex = index + 1;
  }

  return {
    node,
    remainingPrior:
      matchedIndices.size === 0
        ? priorTokens
        : priorTokens.filter((_, idx) => !matchedIndices.has(idx)),
  };
}

const IMPLICIT_KIND_DEFAULTS: Partial<
  Record<FlagDescriptor["kind"], () => unknown>
> = {
  boolean: () => false,
  counter: () => 0,
  array: () => [],
};

function parseEnvValue(flag: FlagDescriptor, raw: string): unknown {
  if (flag.kind === "boolean") {
    return parseBooleanLiteral(raw) ?? false;
  }
  if (flag.kind === "counter") {
    const parsed = parseCounterLiteral(raw);

    return typeof parsed === "number" ? parsed : parsed ? 1 : 0;
  }

  return flag.kind === "array"
    ? raw.split(flag.delimiter ?? ",").map((s) => s.trim())
    : raw;
}

function applyFlagDefaults(
  flags: readonly FlagDescriptor[],
  rawValues: Readonly<Record<string, unknown>>,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = { ...rawValues };
  for (const flag of flags) {
    if (flag.name in resolved) {
      continue;
    }
    const envVal = flag.env ? env[flag.env] : undefined;
    if (envVal) {
      resolved[flag.name] = parseEnvValue(flag, envVal);
    } else if (flag.default !== undefined) {
      resolved[flag.name] = evaluateDefault(flag.default);
    } else if (IMPLICIT_KIND_DEFAULTS[flag.kind]) {
      resolved[flag.name] = IMPLICIT_KIND_DEFAULTS[flag.kind]!();
    }
  }

  return resolved;
}

function buildPartialArgs(
  args: readonly ArgDescriptor[],
  words: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [idx, arg] of args.entries()) {
    if (idx >= words.length) {
      break;
    }
    out[arg.name] = arg.isVariadic ? words.slice(idx) : words[idx];
    if (arg.isVariadic) {
      break;
    }
  }

  return out;
}

function collectConflictedFlags(
  constraints: readonly FlagConstraint[],
  usedFlags: ReadonlySet<string>,
): ReadonlySet<string> {
  const conflicted = new Set<string>();
  for (const { kind, branches } of constraints) {
    if (kind !== "exclusive" && kind !== "oneOf") {
      continue;
    }
    const active = branches.filter((b) =>
      b.flags.some((f) => usedFlags.has(f)),
    );
    if (active.length === 0) {
      continue;
    }
    for (const branch of branches) {
      if (active.length === 1 && branch === active[0]) {
        continue;
      }
      for (const f of branch.flags) {
        if (!usedFlags.has(f)) {
          conflicted.add(f);
        }
      }
    }
  }

  return conflicted;
}

function matchInlineFlagValue(
  parser: ArgvParser,
  flagByName: ReadonlyMap<string, FlagDescriptor>,
  rawCurrent: string,
): { readonly flag: FlagDescriptor; readonly valuePart: string } | undefined {
  const eq = rawCurrent.indexOf("=");
  if (eq === -1 || !rawCurrent.startsWith("-")) {
    return undefined;
  }
  const parsed = parser.parse([rawCurrent]);
  const lastKey = parsed.provided.at(-1);
  const flag = lastKey ? flagByName.get(lastKey) : undefined;
  if (!flag || flag.kind === "boolean" || flag.kind === "counter") {
    return undefined;
  }
  const rawVal = parsed.flags[flag.name];
  const parsedVal = Array.isArray(rawVal) ? rawVal[0] : rawVal;
  const valuePart = rawCurrent.slice(eq + 1);

  return parsedVal === valuePart ? { flag, valuePart } : undefined;
}

async function resolveOption(
  option: CompletionOption | undefined,
  ctx: CompletionContext,
  current: string,
  fallthroughOnUndefined = false,
): Promise<ResolvedCompletions | undefined> {
  if (option === false) {
    return EMPTY_COMPLETIONS;
  }
  if (typeof option === "function") {
    const raw = await option(ctx);

    return fallthroughOnUndefined && raw === undefined
      ? undefined
      : normalizeResult(raw, current);
  }

  return option === undefined ? undefined : normalizeResult(option, current);
}

async function completeFlagValue(
  flag: FlagDescriptor,
  baseCtx: CompletionContext,
): Promise<ResolvedCompletions> {
  if (flag.complete === false || flag.hidden) {
    return EMPTY_COMPLETIONS;
  }

  let headPrefix = "";
  let itemCurrent = baseCtx.current;
  let alreadyPicked: ReadonlySet<string> | undefined;

  if (
    flag.kind === "array" &&
    flag.delimiter &&
    baseCtx.current.includes(flag.delimiter)
  ) {
    const lastIdx = baseCtx.current.lastIndexOf(flag.delimiter);
    headPrefix = baseCtx.current.slice(0, lastIdx + flag.delimiter.length);
    itemCurrent = baseCtx.current.slice(lastIdx + flag.delimiter.length);
    alreadyPicked = new Set(
      baseCtx.current.slice(0, lastIdx).split(flag.delimiter),
    );
  }

  const itemCtx =
    itemCurrent === baseCtx.current
      ? baseCtx
      : { ...baseCtx, current: itemCurrent };
  const resolved =
    (await resolveOption(flag.complete, itemCtx, itemCurrent)) ??
    (flag.complete === undefined
      ? normalizeResult(extractStringEnum(flag.toJsonSchema()), itemCurrent)
      : EMPTY_COMPLETIONS);

  if (!headPrefix || isFileFilterDirective(resolved.directive)) {
    return resolved;
  }

  return {
    directive: resolved.directive,
    candidates: resolved.candidates
      .filter((c) => !alreadyPicked?.has(c.value))
      .map((c) => ({
        value: `${headPrefix}${c.value}`,
        description: c.description,
      })),
  };
}

function completeFlagNames(
  flags: readonly FlagDescriptor[],
  current: string,
  usedFlags: ReadonlySet<string>,
  conflictedFlags: ReadonlySet<string>,
): ResolvedCompletions {
  const isShortOnly =
    current.startsWith("-") && !current.startsWith("--") && current.length > 1;
  const showAllNegated = current.startsWith("--no");
  const items: CompletionCandidate[] = [];

  for (const flag of flags) {
    if (
      flag.hidden ||
      flag.complete === false ||
      conflictedFlags.has(flag.name) ||
      (flag.kind !== "array" &&
        flag.kind !== "counter" &&
        usedFlags.has(flag.name))
    ) {
      continue;
    }

    const { longItems, lazyNeg, shortItem } = collectFlagCandidates({
      target: flag.target,
      aliases: flag.aliases,
      short: flag.short,
      negatable: flag.kind === "boolean" && flag.negatable,
      defaultTrue:
        flag.kind === "boolean" && flag.negatable && flag.default === true,
      description: flag.description ?? "",
    });
    if (!isShortOnly) {
      items.push(...longItems);
      if (lazyNeg && showAllNegated) {
        items.push(lazyNeg);
      }
    }
    if (!current.startsWith("--") && shortItem) {
      items.push(shortItem);
    }
  }

  return normalizeResult(items, current);
}

async function resolvePositionals(
  matchedNode: CommandNode,
  baseCtx: CompletionContext,
  mainArgs: readonly ArgDescriptor[],
  ddArgs: readonly ArgDescriptor[],
  parsed: ArgvParseResult,
): Promise<ResolvedCompletions> {
  const { current, model, node: targetNode, words } = baseCtx;
  const subcommands: CompletionCandidate[] =
    !parsed.hasDoubleDash && words.length === 0
      ? [
          ...collectVisibleSubcommands(model, matchedNode),
          ...(current.length > 0 ? collectVisibleAliases(matchedNode) : []),
        ]
      : [];

  const cmd = targetNode.command;
  if (!cmd || cmd.hidden || cmd.complete === false) {
    return normalizeResult(subcommands, current);
  }

  let activeSlice = mainArgs;
  let activeWords = words;
  if (parsed.hasDoubleDash) {
    if (ddArgs.length > 0) {
      activeSlice = ddArgs;
      activeWords = parsed.doubleDash;
    } else if (cmd.argTokens.includes(DOUBLE_DASH)) {
      activeSlice = [];
      activeWords = parsed.doubleDash;
    } else {
      activeWords = [...words, ...parsed.doubleDash];
    }
  }

  const argIndex = activeWords.length;
  const targetArg =
    argIndex < activeSlice.length
      ? activeSlice[argIndex]
      : activeSlice.at(-1)?.isVariadic
        ? activeSlice.at(-1)
        : undefined;

  const positionalCtx = { ...baseCtx, words: activeWords, argIndex };
  const fallbackEnum = targetArg
    ? extractStringEnum(targetArg.toJsonSchema())
    : undefined;
  const resolved =
    (await resolveOption(targetArg?.complete, positionalCtx, current)) ??
    (await resolveOption(cmd.complete, positionalCtx, current, true)) ??
    (fallbackEnum ? normalizeResult(fallbackEnum, current) : undefined);

  if (!resolved) {
    return normalizeResult(subcommands, current);
  }
  if (subcommands.length === 0 || isFileFilterDirective(resolved.directive)) {
    return resolved;
  }

  return {
    candidates: filterAndDedupe(
      [...subcommands, ...resolved.candidates],
      current,
    ),
    directive: resolved.directive,
  };
}

export async function resolveCompletions(
  model: CliModel,
  input: readonly string[],
  options: ResolveCompletionsOptions = {},
): Promise<ResolvedCompletions> {
  const terminal = options.terminal ?? createMemoryTerminal();
  const priorTokens = input.length > 0 ? input.slice(0, -1) : [];
  const rawCurrent = input.at(-1) ?? "";

  const { node, remainingPrior } = resolveCommandPath(model, priorTokens);
  const targetNode = resolveTargetNode(node);
  const activeFlags = getCommandFlags(model, targetNode, {
    includeBuiltins: true,
  });
  const flagByName = new Map(activeFlags.map((flag) => [flag.name, flag]));
  const targetParser = createArgvParser(activeFlags.map(flagToArgvSpec), {
    stopParsing: targetNode.command?.stopParsing,
  });
  const parsed = targetParser.parse(remainingPrior);

  const rawFlagValues: Record<string, unknown> = {};
  for (const key of parsed.provided) {
    const flag = flagByName.get(key);
    if (!flag) {
      continue;
    }
    const raw = parsed.flags[key];
    rawFlagValues[key] =
      raw === IMPLICIT_FLAG_VALUE
        ? evaluateDefault(flag.implicitValue)
        : flag.kind === "array" && flag.delimiter
          ? (raw as string[]).flatMap((v) => v.split(flag.delimiter!))
          : raw;
  }

  const mainArgs = targetNode.args.filter((a) => !a.afterDoubleDash);
  const ddArgs = targetNode.args.filter((a) => a.afterDoubleDash);
  const baseCtx: CompletionContext = {
    current: rawCurrent,
    words: parsed.positionals,
    rawWords: priorTokens,
    args: {
      ...buildPartialArgs(mainArgs, parsed.positionals),
      ...buildPartialArgs(ddArgs, parsed.doubleDash),
    },
    flags: applyFlagDefaults(activeFlags, rawFlagValues, terminal.env),
    node: targetNode,
    model,
    terminal,
  };

  const pendingFlag = parsed.trailingMissingValueFlag
    ? flagByName.get(parsed.trailingMissingValueFlag)
    : undefined;
  if (pendingFlag) {
    return completeFlagValue(pendingFlag, baseCtx);
  }

  if (!parsed.hasDoubleDash && !parsed.stoppedEarly) {
    const inlineHit = matchInlineFlagValue(
      targetParser,
      flagByName,
      rawCurrent,
    );
    if (inlineHit) {
      return completeFlagValue(inlineHit.flag, {
        ...baseCtx,
        current: inlineHit.valuePart,
      });
    }
    if (rawCurrent.startsWith("-")) {
      const usedFlags = new Set(parsed.provided);

      return completeFlagNames(
        activeFlags,
        rawCurrent,
        usedFlags,
        collectConflictedFlags(targetNode.constraints, usedFlags),
      );
    }
  }

  return resolvePositionals(node, baseCtx, mainArgs, ddArgs, parsed);
}

export function formatCompletionOutput(resolved: ResolvedCompletions): string {
  const lines = resolved.candidates.flatMap((item) => {
    const value = sanitizeCandidateValue(item.value);
    if (!value) {
      return [];
    }
    const desc = sanitizeDescription(item.description);

    return [desc ? `${value}\t${desc}` : value];
  });
  lines.push(`:${resolved.directive}`);

  return lines.join("\n");
}
