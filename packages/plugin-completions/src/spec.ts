import type {
  CliModel,
  CompletionCandidate,
  CompletionOption,
  FlagConstraint,
} from "clerc";
import type { CommandNode, FlagDescriptor } from "clerc/tooling";
import {
  DOUBLE_DASH,
  collectLongParseNames,
  extractStringEnum,
  getCommandFlags,
} from "clerc/tooling";

import {
  collectVisibleAliases,
  collectVisibleSubcommands,
  normalizeResult,
  resolveTargetNode,
  sanitizeCandidateValue,
  sanitizeDescription,
} from "./candidates";
import { ShellCompDirective } from "./directives";

export interface StaticCandidate {
  readonly value: string;
  readonly description: string;
}

/**
 * Static completion IR compiled into shell scripts.
 *
 * Only bounded, deterministic parser rules belong in static shell code; dynamic
 * handlers and non-trivial predicates (e.g. `complete(ctx)` or function
 * `stopParsing`) must fall back to `kind: "dynamic"` / `stopParsing: "dynamic"`
 * rather than expanding the shell state machines.
 */
export type StaticValueSpec =
  | { readonly kind: "none" }
  | {
      readonly kind: "static";
      readonly candidates: readonly StaticCandidate[];
      readonly directive: number;
    }
  | { readonly kind: "dynamic" };

export interface StaticFlagSpec {
  readonly name: string;
  readonly target: string;
  readonly aliases: readonly string[];
  readonly longParseNames: readonly string[];
  readonly short?: string;
  readonly takesValue: boolean;
  readonly acceptsInlineValue: boolean;
  readonly repeatable: boolean;
  readonly negatable: boolean;
  readonly defaultTrue: boolean;
  readonly delimiter?: string;
  readonly completable: boolean;
  readonly description: string;
  readonly value: StaticValueSpec;
}

export interface StaticArgSpec {
  readonly name: string;
  readonly isVariadic: boolean;
  readonly value: StaticValueSpec;
}

export interface StaticTransition {
  readonly token: string;
  readonly targetId: number;
}

export interface StaticNodeSpec {
  readonly id: number;
  readonly transitions: readonly StaticTransition[];
  readonly visibleSubcommands: readonly StaticCandidate[];
  readonly visibleAliases: readonly StaticCandidate[];
  readonly flags: readonly StaticFlagSpec[];
  readonly hasDigitShort: boolean;
  readonly stopParsing:
    "none" | "first-positional" | "unknown-flag" | "dynamic";
  readonly isBuiltinHelp: boolean;
  readonly positionalsDisabled: boolean;
  readonly mainArgs: readonly StaticArgSpec[];
  readonly ddArgs: readonly StaticArgSpec[];
  readonly hasDoubleDashToken: boolean;
  readonly overflowValue: StaticValueSpec;
  readonly conflictGroups: readonly (readonly string[])[];
}

export interface StaticCompletionSpec {
  readonly name: string;
  readonly bin: string;
  readonly fn: string;
  readonly hasDynamic: boolean;
  readonly nodes: readonly StaticNodeSpec[];
}

const NONE_VALUE: StaticValueSpec = { kind: "none" };

export function sanitizeIdentifier(name: string): string {
  const sanitized = name.replace(/\W/g, "_");
  if (!sanitized) {
    return "_";
  }

  return /^\d/.test(sanitized) ? `_${sanitized}` : sanitized;
}

const toStaticCandidates = (
  items: readonly CompletionCandidate[],
): readonly StaticCandidate[] =>
  items.flatMap((item) => {
    const value = sanitizeCandidateValue(item.value);

    return value
      ? [{ value, description: sanitizeDescription(item.description) }]
      : [];
  });

function resolveStaticValueSpec(
  complete: CompletionOption | undefined,
  toJsonSchema?: () => Record<string, unknown>,
  fallback?: StaticValueSpec,
): StaticValueSpec {
  if (complete === false) {
    return NONE_VALUE;
  }
  if (typeof complete === "function") {
    return { kind: "dynamic" };
  }
  const staticResult =
    complete ??
    (fallback === undefined && toJsonSchema
      ? extractStringEnum(toJsonSchema())
      : undefined);
  if (staticResult === undefined) {
    return fallback ?? NONE_VALUE;
  }
  const resolved = normalizeResult(staticResult, "");

  return resolved.candidates.length === 0 &&
    resolved.directive === ShellCompDirective.NoFileComp
    ? NONE_VALUE
    : {
        kind: "static",
        candidates: toStaticCandidates(resolved.candidates),
        directive: resolved.directive,
      };
}

function collectTransitions(
  node: CommandNode,
  nodeIds: ReadonlyMap<CommandNode, number>,
): StaticTransition[] {
  const transitions: StaticTransition[] = [];
  for (const [token, target] of node.children) {
    const targetId = nodeIds.get(target);
    if (targetId !== undefined) {
      transitions.push({ token, targetId });
    }
  }
  for (const [alias, target] of node.aliasIndex) {
    const targetId = node.children.has(alias) ? undefined : nodeIds.get(target);
    if (targetId !== undefined) {
      transitions.push({ token: alias, targetId });
    }
  }

  return transitions;
}

function compileFlagSpec(flag: FlagDescriptor): StaticFlagSpec {
  const completable = !flag.hidden && flag.complete !== false;
  const acceptsInlineValue = flag.kind === "single" || flag.kind === "array";

  return {
    name: flag.name,
    target: flag.target,
    aliases: flag.aliases,
    longParseNames: collectLongParseNames(flag),
    short: flag.short,
    takesValue: acceptsInlineValue && flag.implicitValue === undefined,
    acceptsInlineValue,
    repeatable: flag.kind === "array" || flag.kind === "counter",
    negatable: flag.kind === "boolean" && flag.negatable,
    defaultTrue:
      flag.kind === "boolean" && flag.negatable && flag.default === true,
    delimiter: flag.kind === "array" ? flag.delimiter : undefined,
    completable,
    description: sanitizeDescription(flag.description),
    value:
      completable && acceptsInlineValue
        ? resolveStaticValueSpec(flag.complete, flag.toJsonSchema)
        : NONE_VALUE,
  };
}

function extractConflictGroups(
  constraints: readonly FlagConstraint[],
): string[][] {
  const groups: string[][] = [];
  for (const constraint of constraints) {
    if (constraint.kind !== "exclusive" && constraint.kind !== "oneOf") {
      continue;
    }
    if (constraint.branches.every((b) => b.flags.length === 1)) {
      const group = constraint.branches.map((b) => b.flags[0]);
      if (group.length >= 2) {
        groups.push(group);
      }

      continue;
    }
    for (let i = 0; i < constraint.branches.length; i++) {
      for (let j = i + 1; j < constraint.branches.length; j++) {
        for (const fi of constraint.branches[i].flags) {
          for (const fj of constraint.branches[j].flags) {
            groups.push([fi, fj]);
          }
        }
      }
    }
  }

  return groups;
}

function compileNodeSpec(
  model: CliModel,
  node: CommandNode,
  nodeIds: ReadonlyMap<CommandNode, number>,
): StaticNodeSpec {
  const targetNode = resolveTargetNode(node);
  const flags = getCommandFlags(model, targetNode, {
    includeBuiltins: true,
  }).map(compileFlagSpec);

  const cmd = targetNode.command;
  const rawStop = cmd?.stopParsing;
  const stopParsing: StaticNodeSpec["stopParsing"] =
    rawStop === "first-positional" || rawStop === "unknown-flag"
      ? rawStop
      : typeof rawStop === "function"
        ? "dynamic"
        : "none";

  const isBuiltinHelp = Boolean(
    cmd?.builtin &&
    targetNode.fullPath.length === 1 &&
    targetNode.name === "help",
  );
  const positionalsDisabled =
    !cmd || Boolean(cmd.hidden) || cmd.complete === false;

  const cmdValueSpec =
    !isBuiltinHelp && !positionalsDisabled && cmd.complete !== undefined
      ? resolveStaticValueSpec(cmd.complete)
      : undefined;
  const compileArg = (
    arg: (typeof targetNode.args)[number],
  ): StaticArgSpec => ({
    name: arg.name,
    isVariadic: arg.isVariadic,
    value: resolveStaticValueSpec(arg.complete, arg.toJsonSchema, cmdValueSpec),
  });
  const activeArgs =
    isBuiltinHelp || positionalsDisabled ? [] : targetNode.args;

  return {
    id: nodeIds.get(node)!,
    transitions: collectTransitions(node, nodeIds),
    visibleSubcommands: toStaticCandidates(
      collectVisibleSubcommands(model, node),
    ),
    visibleAliases: toStaticCandidates(collectVisibleAliases(node)),
    flags,
    hasDigitShort: flags.some(
      (f) => f.short !== undefined && f.short >= "0" && f.short <= "9",
    ),
    stopParsing,
    isBuiltinHelp,
    positionalsDisabled,
    mainArgs: activeArgs.filter((a) => !a.afterDoubleDash).map(compileArg),
    ddArgs: activeArgs.filter((a) => a.afterDoubleDash).map(compileArg),
    hasDoubleDashToken:
      !isBuiltinHelp &&
      !positionalsDisabled &&
      cmd.argTokens.includes(DOUBLE_DASH),
    overflowValue: cmdValueSpec ?? NONE_VALUE,
    conflictGroups: extractConflictGroups(targetNode.constraints),
  };
}

const nodeHasDynamic = (node: StaticNodeSpec): boolean =>
  node.stopParsing === "dynamic" ||
  node.overflowValue.kind === "dynamic" ||
  node.flags.some((f) => f.value.kind === "dynamic") ||
  node.mainArgs.some((a) => a.value.kind === "dynamic") ||
  node.ddArgs.some((a) => a.value.kind === "dynamic");

export function buildCompletionSpec(
  model: CliModel,
  executable?: string,
): StaticCompletionSpec {
  const orderedNodes: CommandNode[] = [];
  const nodeIds = new Map<CommandNode, number>();
  function visit(node: CommandNode): void {
    if (nodeIds.has(node)) {
      return;
    }
    nodeIds.set(node, orderedNodes.length);
    orderedNodes.push(node);
    for (const child of node.children.values()) {
      visit(child);
    }
  }
  visit(model.tree.root);

  const name = model.meta.name;
  const nodes = orderedNodes.map((node) =>
    compileNodeSpec(model, node, nodeIds),
  );

  return {
    name,
    bin: executable ?? name,
    fn: sanitizeIdentifier(name),
    hasDynamic: nodes.some(nodeHasDynamic),
    nodes,
  };
}
