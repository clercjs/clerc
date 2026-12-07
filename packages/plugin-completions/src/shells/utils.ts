import type { StaticCandidate, StaticFlagSpec, StaticNodeSpec } from "../spec";

export const sanitizeComment = (value: string): string =>
  value.replace(/[\r\n]+/g, " ");

export const shQuote = (value: string): string =>
  `'${value.replace(/'/g, "'\\''")}'`;

export const fishQuote = (value: string): string =>
  `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export const psQuote = (value: string): string =>
  `'${value.replace(/'/g, "''")}'`;

export const digitShortChars = (node: StaticNodeSpec): string =>
  node.flags
    .map((f) => f.short)
    .filter((s): s is string => s !== undefined && s >= "0" && s <= "9")
    .join("");

export function shortStartPattern(node: StaticNodeSpec): string {
  const digits = digitShortChars(node);

  return digits ? `^(--|-[A-Za-z${digits}])` : "^(--|-[A-Za-z])";
}

export function shortStartCharPattern(node: StaticNodeSpec): string {
  const digits = digitShortChars(node);

  return digits ? `^[A-Za-z${digits}]` : "^[A-Za-z]";
}

export const hasPositionalValues = (node: StaticNodeSpec): boolean =>
  !node.isBuiltinHelp &&
  !node.positionalsDisabled &&
  (node.mainArgs.some((a) => a.value.kind !== "none") ||
    node.ddArgs.some((a) => a.value.kind !== "none") ||
    node.overflowValue.kind !== "none");

export interface FlagCandidates {
  readonly longItems: readonly StaticCandidate[];
  readonly lazyNeg?: StaticCandidate;
  readonly shortItem?: StaticCandidate;
}

export function collectFlagCandidates(flag: StaticFlagSpec): FlagCandidates {
  const longItems: StaticCandidate[] = [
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
