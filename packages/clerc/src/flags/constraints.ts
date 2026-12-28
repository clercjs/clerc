import { ConstraintError } from "../errors";
import { formatFlagName, joinList } from "../utils";
import type {
  CompiledFlagEntry,
  ConstraintBranch,
  ConstraintKind,
  ConstraintOptions,
  FlagConstraint,
  FlagsConstraintNode,
  FlagsGroupNode,
  FlagsInput,
  InferExclusiveTuple,
  InferFlagsInput,
  InferOneOfTuple,
  InferTogether,
  ValidateFlagsInput,
} from "./types";
import { FLAGS_NODE } from "./types";

const createConstraintNode = <Out>(
  kind: ConstraintKind,
  branches: readonly FlagsInput[],
  options?: ConstraintOptions,
): FlagsConstraintNode<Out> => ({
  [FLAGS_NODE]: kind,
  branches,
  options,
  message: (message) =>
    createConstraintNode<Out>(kind, branches, { ...options, message }),
  hints: (...hints) =>
    createConstraintNode<Out>(kind, branches, { ...options, hints }),
});

export const oneOf = <
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const Rest extends readonly FlagsInput[] = readonly [],
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  ...rest: ValidateFlagsInput<Rest>
): FlagsConstraintNode<InferOneOfTuple<readonly [B1, B2, ...Rest]>> =>
  createConstraintNode("oneOf", [
    first as FlagsInput,
    second as FlagsInput,
    ...(rest as readonly FlagsInput[]),
  ]);

export const exclusive = <
  const B1 extends FlagsInput,
  const B2 extends FlagsInput,
  const Rest extends readonly FlagsInput[] = readonly [],
>(
  first: ValidateFlagsInput<B1>,
  second: ValidateFlagsInput<B2>,
  ...rest: ValidateFlagsInput<Rest>
): FlagsConstraintNode<InferExclusiveTuple<readonly [B1, B2, ...Rest]>> =>
  createConstraintNode("exclusive", [
    first as FlagsInput,
    second as FlagsInput,
    ...(rest as readonly FlagsInput[]),
  ]);

export const together = <const F extends FlagsInput>(
  flags: ValidateFlagsInput<F>,
): FlagsConstraintNode<InferTogether<F>> =>
  createConstraintNode("together", [flags as FlagsInput]);

export const atLeastOne = <const F extends FlagsInput>(
  flags: ValidateFlagsInput<F>,
): FlagsConstraintNode<InferFlagsInput<F>> =>
  createConstraintNode("atLeastOne", [flags as FlagsInput]);

export const createFlagsGroup = <F extends FlagsInput>(
  title: string,
  flags: F,
): FlagsGroupNode<F> => ({
  [FLAGS_NODE]: "group",
  title,
  flags,
});

export const isFlagsNode = (
  value: unknown,
): value is FlagsGroupNode | FlagsConstraintNode =>
  typeof value === "object" && value !== null && FLAGS_NODE in value;

const flagLabel = (
  name: string,
  byName: ReadonlyMap<string, CompiledFlagEntry>,
): string => `'${byName.get(name)?.target ?? formatFlagName(name)}'`;

const formatBranchLabel = (
  branch: ConstraintBranch,
  byName: ReadonlyMap<string, CompiledFlagEntry>,
): string => branch.flags.map((f) => flagLabel(f, byName)).join(" + ");

function collectConstraintEnvHints(
  flagNames: readonly string[],
  byName: ReadonlyMap<string, CompiledFlagEntry>,
  conjunction: "and" | "or" = "or",
): string[] | undefined {
  const envs: string[] = [];
  for (const name of flagNames) {
    const env = byName.get(name)?.env;
    if (env && !envs.includes(env)) {
      envs.push(env);
    }
  }

  return envs.length > 0
    ? [`you can also set ${joinList(envs, conjunction)}`]
    : undefined;
}

function throwMissingDependencies(
  presentNames: readonly string[],
  missingNames: readonly string[],
  constraint: FlagConstraint,
  byName: ReadonlyMap<string, CompiledFlagEntry>,
): never {
  throw new ConstraintError(
    constraint.message ??
      `${joinList(
        presentNames.map((f) => flagLabel(f, byName)),
        "and",
      )} requires ${joinList(
        missingNames.map((f) => flagLabel(f, byName)),
        "and",
      )}`,
    {
      hints:
        constraint.hints ??
        collectConstraintEnvHints(missingNames, byName, "and"),
    },
  );
}

export function validateFlagConstraints(
  constraints: readonly FlagConstraint[],
  provided: ReadonlySet<string>,
  byName: ReadonlyMap<string, CompiledFlagEntry>,
): void {
  for (const constraint of constraints) {
    const activeBranches = constraint.branches.filter((b) =>
      b.flags.some((f) => provided.has(f)),
    );

    if (constraint.kind === "exclusive" || constraint.kind === "oneOf") {
      if (activeBranches.length > 1) {
        const labels = activeBranches.map((b) => formatBranchLabel(b, byName));

        throw new ConstraintError(
          constraint.message ??
            `${joinList(labels, "and")} cannot be used together`,
          { hints: constraint.hints },
        );
      }
      if (constraint.kind === "oneOf" && activeBranches.length === 0) {
        const labels = constraint.branches.map((b) =>
          formatBranchLabel(b, byName),
        );

        throw new ConstraintError(
          constraint.message ??
            `exactly one of ${joinList(labels, "or")} is required`,
          {
            hints:
              constraint.hints ??
              collectConstraintEnvHints(constraint.flags, byName),
          },
        );
      }
      if (activeBranches.length === 1) {
        const active = activeBranches[0];
        const missing = active.requiredFlags.filter((f) => !provided.has(f));
        if (missing.length > 0) {
          throwMissingDependencies(
            active.flags.filter((f) => provided.has(f)),
            missing,
            constraint,
            byName,
          );
        }
      }
    } else if (constraint.kind === "atLeastOne") {
      if (activeBranches.length === 0) {
        const labels = constraint.flags.map((f) => flagLabel(f, byName));

        throw new ConstraintError(
          constraint.message ??
            (constraint.group
              ? `at least one option in '${constraint.group}' is required (${labels.join(", ")})`
              : `at least one of ${joinList(labels, "or")} is required`),
          {
            hints:
              constraint.hints ??
              collectConstraintEnvHints(constraint.flags, byName),
          },
        );
      }
    } else if (
      activeBranches.length > 0 &&
      activeBranches.length < constraint.flags.length
    ) {
      throwMissingDependencies(
        constraint.flags.filter((f) => provided.has(f)),
        constraint.flags.filter((f) => !provided.has(f)),
        constraint,
        byName,
      );
    }
  }
}
