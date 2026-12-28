import type { ArgDescriptor } from "./args";
import type { CommandNode } from "./command-tree";
import { getCommandFlags, resolveCommandNode } from "./command-tree";
import { ClercError, ValidationError } from "./errors";
import { flagToArgvSpec } from "./flags";
import type { ArgvParser } from "./parser";
import { DOUBLE_DASH, createArgvParser } from "./parser";
import type { CliModel, InvokeInput } from "./types";

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function validateKnownArgNames(
  descriptors: readonly ArgDescriptor[],
  inputArgs?: Readonly<Record<string, unknown>>,
): void {
  if (!inputArgs) {
    return;
  }
  const known = new Set(descriptors.map((item) => item.name));
  for (const [name, value] of Object.entries(inputArgs)) {
    if (value !== undefined && !known.has(name)) {
      throw new ValidationError(name, value, [
        { message: `unknown argument '${name}'` },
      ]);
    }
  }
}

function serializeArgSlice(
  defs: readonly ArgDescriptor[],
  inputArgs?: Readonly<Record<string, unknown>>,
): { readonly values: string[]; readonly owners: ArgDescriptor[] } {
  const values: string[] = [];
  const owners: ArgDescriptor[] = [];
  let missing: string | undefined;

  for (const arg of defs) {
    const value =
      inputArgs && Object.hasOwn(inputArgs, arg.name)
        ? inputArgs[arg.name]
        : undefined;
    if (value === undefined) {
      missing ??= arg.name;

      continue;
    }
    if (arg.isVariadic && !Array.isArray(value)) {
      throw new ValidationError(arg.token, value, [
        { message: "expected an array" },
      ]);
    }
    const items = arg.isVariadic ? (value as unknown[]) : [value];
    if (items.length === 0) {
      missing ??= arg.name;

      continue;
    }
    if (missing !== undefined) {
      throw new ClercError(`"${arg.name}" cannot be set without "${missing}"`, {
        code: "ERR_VALIDATION",
      });
    }
    for (const item of items) {
      values.push(String(item));
      owners.push(arg);
    }
  }

  return { values, owners };
}

export function serializeArgs(
  descriptors: readonly ArgDescriptor[],
  inputArgs?: Readonly<Record<string, unknown>>,
): {
  readonly main: readonly string[];
  readonly after: readonly string[];
  readonly mainOwners: readonly ArgDescriptor[];
} {
  validateKnownArgNames(descriptors, inputArgs);
  const main = serializeArgSlice(
    descriptors.filter((arg) => !arg.afterDoubleDash),
    inputArgs,
  );
  const after = serializeArgSlice(
    descriptors.filter((arg) => arg.afterDoubleDash),
    inputArgs,
  );

  return { main: main.values, after: after.values, mainOwners: main.owners };
}

export function formatCommandArgv(
  node: CommandNode,
  parser: ArgvParser,
  input: InvokeInput,
): string[] {
  const { main, after, mainOwners } = serializeArgs(node.args, input.args);
  const rawDoubleDash = input.doubleDash ?? [];
  if (after.length > 0 && rawDoubleDash.length > 0) {
    throw new ClercError(
      'cannot specify both post-"--" arguments and "doubleDash"',
      { code: "ERR_VALIDATION" },
    );
  }

  const doubleDash = after.length > 0 ? after : rawDoubleDash;
  const hasDoubleDashSpec =
    node.args.some((arg) => arg.afterDoubleDash) ||
    Boolean(node.command?.argTokens.includes(DOUBLE_DASH));
  const flagTokens = parser.format({ flags: input.flags });
  const collides =
    main.length > 0 &&
    (node.children.has(main[0]) || node.aliasIndex.has(main[0]));

  const check = parser.parse([...flagTokens, ...main]);
  const mainUnambiguous =
    !collides &&
    sameList(check.positionals, main) &&
    (doubleDash.length === 0 || !check.stoppedEarly);

  if (mainUnambiguous) {
    return [
      ...node.fullPath,
      ...flagTokens,
      ...main,
      ...(doubleDash.length > 0 ? [DOUBLE_DASH, ...doubleDash] : []),
    ];
  }

  if (!hasDoubleDashSpec) {
    return [
      ...node.fullPath,
      ...flagTokens,
      DOUBLE_DASH,
      ...main,
      ...doubleDash,
    ];
  }

  if (collides) {
    throw new ClercError(
      `"${mainOwners[0].name}" cannot be "${main[0]}", it collides with a subcommand`,
      { code: "ERR_VALIDATION" },
    );
  }
  if (doubleDash.length > 0 && check.stoppedEarly) {
    throw new ClercError(
      'cannot format "--" arguments after stopParsing has already stopped',
      { code: "ERR_VALIDATION" },
    );
  }

  const badIdx = main.findIndex((v, i) => check.positionals[i] !== v);
  const owner = mainOwners[badIdx === -1 ? 0 : badIdx];

  throw new ClercError(
    `"${owner.name}" cannot start with "-", it would be parsed as a flag`,
    { code: "ERR_VALIDATION" },
  );
}

export function toArgv(model: CliModel, input: InvokeInput): string[] {
  const node = resolveCommandNode(model.tree, input.commandPath);
  const parser = createArgvParser(
    getCommandFlags(model, node, { includeBuiltins: true }).map(flagToArgvSpec),
    { stopParsing: node.command?.stopParsing },
  );

  return formatCommandArgv(node, parser, input);
}
