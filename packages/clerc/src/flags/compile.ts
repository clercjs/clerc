import { InvalidSchemaError } from "../errors";
import type { ArgvFlagSpec } from "../parser";
import {
  describeType,
  validateArraySchemaOptions,
  withArrayJsonSchema,
} from "../schema";
import type { GroupDefinition } from "../types";
import {
  camelCase,
  formatFlagName,
  kebabCase,
  plural,
  toArray,
} from "../utils";
import { normalizeSchemaOption } from "../value-pipeline";
import { isFlagsNode } from "./constraints";
import type {
  CompiledFlagEntry,
  CompiledFlagSet,
  ConstraintBranch,
  FlagConstraint,
  FlagDefinitionValue,
  FlagDescriptor,
  FlagOptions,
  FlagsConstraintNode,
  FlagsDefinition,
  FlagsInput,
} from "./types";
import { FLAGS_NODE } from "./types";

export const createBuiltinFlagDescriptor = (
  name: string,
  short: string | undefined,
  description: string,
): FlagDescriptor => ({
  name,
  target: formatFlagName(name),
  short,
  aliases: [],
  kind: "boolean",
  display: "boolean",
  description,
  unique: false,
  required: false,
  negatable: false,
  hidden: false,
  toJsonSchema: () => ({ type: "boolean" }),
});

export const flagToArgvSpec = (flag: FlagDescriptor): ArgvFlagSpec => ({
  key: flag.name,
  kind: flag.kind,
  short: flag.short,
  aliases: flag.aliases.length > 0 ? flag.aliases : undefined,
  negatable: flag.kind === "boolean" ? flag.negatable : undefined,
  optionalValue: flag.implicitValue !== undefined,
});

export function collectLongParseNames(flag: FlagDescriptor): readonly string[] {
  const base = new Set<string>();
  function addVariants(raw: string): void {
    base.add(raw);
    base.add(camelCase(raw));
    base.add(kebabCase(raw));
  }

  addVariants(flag.name);
  if (flag.target.startsWith("--")) {
    base.add(flag.target.slice(2));
  }
  for (const alias of flag.aliases) {
    addVariants(alias);
  }

  const all = new Set(base);
  if (flag.kind === "boolean" && flag.negatable) {
    for (const name of base) {
      all.add(`no-${name}`);
    }
  }

  return [...all];
}

function compileSingleFlagEntry(
  name: string,
  rawDef: FlagDefinitionValue,
  groupTitle: string | undefined,
  suppressGlobalRequired: boolean,
): { readonly entry: CompiledFlagEntry; readonly declaredRequired: boolean } {
  const norm = normalizeSchemaOption<FlagOptions>(rawDef);
  if (norm.required && norm.default !== undefined) {
    throw new InvalidSchemaError(
      `Flag "${name}" cannot be both required and have a default value.`,
    );
  }

  const { kind, display, convert, toJsonSchema } = describeType(
    norm.type,
    Boolean(norm.multiple),
  );
  if (norm.delimiter !== undefined && (kind !== "array" || !norm.delimiter)) {
    throw new InvalidSchemaError(
      `Flag "${name}" delimiter requires a non-empty string on an array flag.`,
    );
  }
  if (norm.implicitValue !== undefined && kind !== "single") {
    throw new InvalidSchemaError(
      `Flag "${name}" implicitValue can only be used with single-value flag types.`,
    );
  }
  validateArraySchemaOptions(`Flag "${name}"`, kind === "array", norm);

  const declaredRequired = Boolean(norm.required);
  const aliases = norm.aliases ? toArray(norm.aliases).map(kebabCase) : [];
  const hasArrayConstraints =
    kind === "array" &&
    (Boolean(norm.unique) ||
      norm.minItems !== undefined ||
      norm.maxItems !== undefined);

  return {
    declaredRequired,
    entry: {
      name,
      target: formatFlagName(name),
      short: norm.short,
      aliases,
      kind,
      display,
      description: norm.description,
      placeholder: norm.placeholder,
      default: norm.default,
      implicitValue: norm.implicitValue,
      delimiter: norm.delimiter,
      unique: Boolean(norm.unique),
      minItems: norm.minItems,
      maxItems: norm.maxItems,
      required: suppressGlobalRequired ? false : declaredRequired,
      env: norm.env,
      negatable: kind === "boolean" && norm.negatable !== false,
      group: norm.group ?? groupTitle,
      hidden: Boolean(norm.hidden),
      deprecated: norm.deprecated,
      complete: norm.complete,
      meta: norm.meta,
      toJsonSchema: hasArrayConstraints
        ? () => withArrayJsonSchema(toJsonSchema(), norm)
        : toJsonSchema,
      convert,
    },
  };
}

export function compileFlagsInputs(
  inputs: readonly (FlagsInput | undefined)[],
): CompiledFlagSet {
  const entryMap = new Map<string, CompiledFlagEntry>();
  const constraints: FlagConstraint[] = [];
  const groups: GroupDefinition[] = [];
  const seenGroups = new Set<string>();

  function registerGroup(title: string): void {
    if (!seenGroups.has(title)) {
      seenGroups.add(title);
      groups.push({ key: title, title });
    }
  }

  function compileConstraint(
    node: FlagsConstraintNode,
    groupTitle: string | undefined,
    suppressRequired: boolean,
    directGroupTitle: string | undefined,
  ): ConstraintBranch {
    const kind = node[FLAGS_NODE];
    if (kind === "oneOf" || kind === "exclusive") {
      if (node.branches.length < 2) {
        throw new InvalidSchemaError(
          `Constraint "${kind}" requires at least 2 branches.`,
        );
      }
      const seen = new Set<string>();
      const allFlags: string[] = [];
      const allRequired: string[] = [];
      const branches: ConstraintBranch[] = [];

      for (const branchInput of node.branches) {
        const branch = walk(branchInput, groupTitle, true);
        if (branch.flags.length === 0) {
          throw new InvalidSchemaError(
            `Constraint "${kind}" branch must define at least one flag.`,
          );
        }
        for (const f of branch.flags) {
          if (seen.has(f)) {
            throw new InvalidSchemaError(
              `Flag "${f}" appears in multiple branches of "${kind}".`,
            );
          }
          seen.add(f);
          allFlags.push(f);
        }
        allRequired.push(...branch.requiredFlags);
        branches.push(branch);
      }
      constraints.push({
        kind,
        flags: allFlags,
        branches,
        group: directGroupTitle,
        message: node.options?.message,
        hints: node.options?.hints,
      });

      return { flags: allFlags, requiredFlags: allRequired };
    }

    const inner = walk(
      node.branches[0],
      groupTitle,
      suppressRequired || kind === "together",
    );
    const minFlags = kind === "together" ? 2 : 1;
    const uniqueFlags = [...new Set(inner.flags)];
    if (uniqueFlags.length < minFlags) {
      throw new InvalidSchemaError(
        `Constraint "${kind}" requires at least ${minFlags} distinct ${plural(minFlags, "flag")}.`,
      );
    }
    constraints.push({
      kind,
      flags: uniqueFlags,
      branches: uniqueFlags.map((f) => ({ flags: [f], requiredFlags: [f] })),
      group: directGroupTitle,
      message: node.options?.message,
      hints: node.options?.hints,
    });

    return { flags: uniqueFlags, requiredFlags: inner.requiredFlags };
  }

  function walk(
    node: FlagsInput | undefined,
    groupTitle: string | undefined,
    suppressRequired: boolean,
    directGroupTitle?: string,
  ): ConstraintBranch {
    if (!node) {
      return { flags: [], requiredFlags: [] };
    }
    if (Array.isArray(node)) {
      const flags: string[] = [];
      const requiredFlags: string[] = [];
      for (const item of node) {
        const res = walk(item, groupTitle, suppressRequired);
        flags.push(...res.flags);
        requiredFlags.push(...res.requiredFlags);
      }

      return { flags, requiredFlags };
    }
    if (isFlagsNode(node)) {
      if (node[FLAGS_NODE] !== "group") {
        return compileConstraint(
          node,
          groupTitle,
          suppressRequired,
          directGroupTitle,
        );
      }
      if (!node.title.trim()) {
        throw new InvalidSchemaError("Flag group title cannot be empty.");
      }
      registerGroup(node.title);
      const inner = node.flags as FlagsInput;
      const isDirectConstraint =
        isFlagsNode(inner) && inner[FLAGS_NODE] !== "group";

      return walk(
        inner,
        node.title,
        suppressRequired,
        isDirectConstraint ? node.title : undefined,
      );
    }

    const record = node as FlagsDefinition;
    const flags: string[] = [];
    const requiredFlags: string[] = [];
    for (const name of Object.keys(record)) {
      const { entry, declaredRequired } = compileSingleFlagEntry(
        name,
        record[name],
        groupTitle,
        suppressRequired,
      );
      if (entry.group) {
        registerGroup(entry.group);
      }
      entryMap.set(name, entry);
      flags.push(name);
      if (declaredRequired) {
        requiredFlags.push(name);
      }
    }

    return { flags, requiredFlags };
  }

  for (const input of inputs) {
    walk(input, undefined, false);
  }

  const entries = [...entryMap.values()];
  const specs: ArgvFlagSpec[] = [];
  const knownNames: string[] = [];
  for (const entry of entries) {
    specs.push(flagToArgvSpec(entry));
    knownNames.push(kebabCase(entry.name), ...entry.aliases);
  }

  return {
    flags: { entries, byName: entryMap, specs, knownNames },
    constraints,
    groups,
    declaredNames: new Set(entryMap.keys()),
  };
}
