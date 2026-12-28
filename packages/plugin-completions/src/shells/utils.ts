import type {
  StaticArgSpec,
  StaticCompletionSpec,
  StaticNodeSpec,
  StaticValueSpec,
} from "../spec";

export const DEFAULT_SHORT_START_RE = "^(--|-[A-Za-z])";
export const DEFAULT_SHORT_CHAR_RE = "^[A-Za-z]";

export const sanitizeComment = (value: string): string =>
  value.replace(/[\r\n]+/g, " ");

export const shQuote = (value: string): string =>
  `'${value.replace(/'/g, "'\\''")}'`;

export const fishQuote = (value: string): string =>
  `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export const psQuote = (value: string): string =>
  `'${value.replace(/'/g, "''")}'`;

const digitShortChars = (node: StaticNodeSpec): string =>
  node.flags
    .map((f) => f.short)
    .filter((s): s is string => s !== undefined && s >= "0" && s <= "9")
    .join("");

export function shortStartPattern(node: StaticNodeSpec): string {
  const digits = digitShortChars(node);

  return digits ? `^(--|-[A-Za-z${digits}])` : DEFAULT_SHORT_START_RE;
}

export function shortStartCharPattern(node: StaticNodeSpec): string {
  const digits = digitShortChars(node);

  return digits ? `^[A-Za-z${digits}]` : DEFAULT_SHORT_CHAR_RE;
}

export const hasPositionalValues = (node: StaticNodeSpec): boolean =>
  !node.isBuiltinHelp &&
  !node.positionalsDisabled &&
  (node.mainArgs.some((a) => a.value.kind !== "none") ||
    node.ddArgs.some((a) => a.value.kind !== "none") ||
    node.overflowValue.kind !== "none");

export interface SpecSummary {
  readonly nodesWithConflicts: readonly StaticNodeSpec[];
  readonly digitNodes: readonly StaticNodeSpec[];
  readonly stopNodes: readonly StaticNodeSpec[];
  readonly hasDynamicStop: boolean;
  readonly helpNode: StaticNodeSpec | undefined;
  readonly disabledNodes: readonly StaticNodeSpec[];
}

export function summarizeSpec(spec: StaticCompletionSpec): SpecSummary {
  const { nodes } = spec;
  const stopNodes = nodes.filter((n) => n.stopParsing !== "none");

  return {
    nodesWithConflicts: nodes.filter((n) => n.conflictGroups.length > 0),
    digitNodes: nodes.filter((n) => n.hasDigitShort),
    stopNodes,
    hasDynamicStop: stopNodes.some((n) => n.stopParsing === "dynamic"),
    helpNode: nodes.find((n) => n.isBuiltinHelp),
    disabledNodes: nodes.filter((n) => n.positionalsDisabled),
  };
}

export type PositionalIndexSource = "main" | "dd" | "combined";

export type PositionalBranchPlan =
  | { readonly kind: "value"; readonly spec: StaticValueSpec }
  | {
      readonly kind: "slice";
      readonly index: PositionalIndexSource;
      readonly args: readonly StaticArgSpec[];
      readonly variadic: boolean;
      readonly overflow: StaticValueSpec;
    };

const planSlice = (
  args: readonly StaticArgSpec[],
  index: PositionalIndexSource,
  overflow: StaticValueSpec,
): PositionalBranchPlan =>
  args.length === 0
    ? { kind: "value", spec: overflow }
    : {
        kind: "slice",
        index,
        args,
        variadic: args.at(-1)!.isVariadic,
        overflow,
      };

export const planNodePositionals = (node: StaticNodeSpec) => ({
  afterDd:
    node.ddArgs.length > 0
      ? planSlice(node.ddArgs, "dd", node.overflowValue)
      : node.hasDoubleDashToken
        ? ({ kind: "value", spec: node.overflowValue } as const)
        : planSlice(node.mainArgs, "combined", node.overflowValue),
  beforeDd: planSlice(node.mainArgs, "main", node.overflowValue),
});
