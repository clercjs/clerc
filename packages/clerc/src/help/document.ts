import type { ArgDescriptor } from "../args";
import type { CommandNode, CommandTree } from "../command-tree";
import { getCommandFlags } from "../command-tree";
import type { ConstraintKind, FlagConstraint, FlagDescriptor } from "../flags";
import { DOUBLE_DASH } from "../parser";
import type { CliModel, GroupDefinition } from "../types";
import {
  formatFlagName,
  formatVersion,
  resolveAsyncValue,
  safeStringify,
} from "../utils";

export interface HelpHeader {
  readonly name: string;
  readonly commandPath: readonly string[];
  readonly version: string;
  readonly description?: string;
  readonly aliases: readonly string[];
}

export interface HelpUsageArg {
  readonly text: string;
  readonly kind: "arg" | "double-dash";
  readonly optional: boolean;
}

export interface HelpUsage {
  readonly command: string;
  readonly subcommand: "required" | "optional" | "none";
  readonly hasOptions: boolean;
  readonly args: readonly HelpUsageArg[];
}

export interface HelpArgumentItem {
  readonly name: string;
  readonly token: string;
  readonly typeLabel?: string;
  readonly description?: string;
  readonly defaultText?: string;
  readonly env?: string;
  readonly required: boolean;
  readonly variadic: boolean;
}

export interface HelpCommandItem {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly description?: string;
  readonly isDefault?: boolean;
  readonly deprecated?: boolean | string;
}

export interface HelpCommandGroup {
  readonly key?: string;
  readonly title: string;
  readonly items: readonly HelpCommandItem[];
}

export interface HelpOptionItem {
  readonly name: string;
  readonly longName: string;
  readonly short?: string;
  readonly aliases: readonly string[];
  readonly negatedName?: string;
  readonly placeholder?: string;
  readonly optionalValue: boolean;
  readonly description?: string;
  readonly required: boolean;
  readonly defaultText?: string;
  readonly env?: string;
  readonly deprecated?: boolean | string;
  readonly constraints?: readonly string[];
}

export interface HelpOptionGroup {
  readonly key?: string;
  readonly title: string;
  readonly tags?: readonly string[];
  readonly items: readonly HelpOptionItem[];
}

export interface HelpExampleItem {
  readonly command: string;
  readonly description?: string;
}

export interface HelpDocument {
  readonly header: HelpHeader;
  readonly usage: HelpUsage;
  readonly arguments: readonly HelpArgumentItem[];
  readonly commandGroups: readonly HelpCommandGroup[];
  readonly optionGroups: readonly HelpOptionGroup[];
  readonly globalOptionGroups: readonly HelpOptionGroup[];
  readonly hasCustomCommandGroups: boolean;
  readonly hasCustomOptionGroups: boolean;
  readonly hasCustomGlobalOptionGroups: boolean;
  readonly examples: readonly HelpExampleItem[];
  readonly notes: readonly string[];
}

export interface BuildHelpDocumentOptions {
  readonly filter?: (node: CommandNode) => boolean;
}

export const formatFullCommandName = (
  cliName: string,
  commandPath: readonly string[],
): string =>
  commandPath.length > 0 ? `${cliName} ${commandPath.join(" ")}` : cliName;

export function formatUsageLine(usage: HelpUsage): string {
  const parts = [usage.command];
  if (usage.subcommand === "required") {
    parts.push("<command>");
  } else if (usage.subcommand === "optional") {
    parts.push("[command]");
  }
  if (usage.hasOptions) {
    parts.push("[options]");
  }
  for (const arg of usage.args) {
    parts.push(arg.text);
  }

  return parts.join(" ");
}

export const formatDeprecationText = (deprecated?: boolean | string): string =>
  deprecated
    ? typeof deprecated === "string"
      ? `deprecated: ${deprecated}`
      : "deprecated"
    : "";

function getBucket<T>(map: Map<string, T[]>, key: string): T[] {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }

  return list;
}

function formatDefaultValue(value: unknown): string | undefined {
  if (typeof value === "function") {
    return "display" in value && typeof value.display === "string"
      ? value.display
      : undefined;
  }
  if (typeof value === "string") {
    return value.length === 0 || /[\s"']/.test(value)
      ? JSON.stringify(value)
      : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return safeStringify(value);
}

const buildOptionItem = (
  flag: FlagDescriptor,
  constraints?: readonly string[],
): HelpOptionItem => ({
  name: flag.name,
  longName: flag.target,
  short: flag.short,
  aliases: flag.aliases.map(formatFlagName),
  negatedName:
    flag.kind === "boolean" && flag.negatable && flag.default === true
      ? `--no-${flag.target.slice(2)}`
      : undefined,
  placeholder:
    flag.placeholder ??
    (flag.kind === "boolean" || flag.kind === "counter"
      ? undefined
      : `<${flag.display}>`),
  optionalValue: flag.implicitValue !== undefined,
  description: flag.description,
  required: flag.required,
  defaultText:
    flag.default !== undefined &&
    (flag.kind !== "boolean" || flag.default !== false)
      ? formatDefaultValue(flag.default)
      : undefined,
  env: flag.env,
  deprecated: flag.deprecated,
  ...(constraints?.length ? { constraints } : {}),
});

const buildArgumentItem = (arg: ArgDescriptor): HelpArgumentItem => ({
  name: arg.name,
  token: arg.token,
  typeLabel: arg.display,
  description: arg.description,
  defaultText:
    arg.default === undefined ? undefined : formatDefaultValue(arg.default),
  env: arg.env,
  required: arg.isRequired,
  variadic: arg.isVariadic,
});

const GROUP_CONSTRAINT_BADGES: Readonly<Record<ConstraintKind, string>> = {
  exclusive: "exclusive",
  oneOf: "one of",
  atLeastOne: "at least one",
  together: "together",
};

function collectConstraintAnnotations(
  constraints: readonly FlagConstraint[],
  flagMap: ReadonlyMap<string, FlagDescriptor>,
  visibleFlagGroups: ReadonlySet<string>,
) {
  const flagTags = new Map<string, string[]>();
  const groupTags = new Map<string, string[]>();
  const fmt = (name: string) =>
    flagMap.get(name)?.target ?? formatFlagName(name);
  function pushUnique(map: Map<string, string[]>, key: string, tag: string) {
    const list = getBucket(map, key);
    if (!list.includes(tag)) {
      list.push(tag);
    }
  }

  for (const constraint of constraints) {
    const activeFlags = constraint.flags.filter((f) => flagMap.has(f));
    if (activeFlags.length === 0) {
      continue;
    }
    if (constraint.group && visibleFlagGroups.has(constraint.group)) {
      pushUnique(
        groupTags,
        constraint.group,
        GROUP_CONSTRAINT_BADGES[constraint.kind],
      );

      continue;
    }

    switch (constraint.kind) {
      case "exclusive": {
        for (const branch of constraint.branches) {
          const others = constraint.branches
            .filter((other) => other !== branch)
            .flatMap((other) => other.flags)
            .filter((f) => flagMap.has(f))
            .map(fmt);
          if (others.length === 0) {
            continue;
          }
          const tag = `conflicts: ${others.join(", ")}`;
          for (const f of branch.flags) {
            if (flagMap.has(f)) {
              pushUnique(flagTags, f, tag);
            }
          }
        }

        break;
      }
      case "together": {
        for (const f of activeFlags) {
          const others = activeFlags.filter((other) => other !== f).map(fmt);
          if (others.length > 0) {
            pushUnique(flagTags, f, `with: ${others.join(", ")}`);
          }
        }

        break;
      }
      case "oneOf":
      case "atLeastOne": {
        const tag = `${GROUP_CONSTRAINT_BADGES[constraint.kind]}: ${activeFlags.map(fmt).join(", ")}`;
        for (const f of activeFlags) {
          pushUnique(flagTags, f, tag);
        }
      }
    }
  }

  return { flagTags, groupTags };
}

function groupItems<T, R>(options: {
  readonly items: readonly T[];
  readonly getGroup: (item: T) => string | undefined;
  readonly mapItem: (item: T) => R;
  readonly groups: readonly GroupDefinition[];
  readonly ungroupedTitle: string;
  readonly groupedFallbackTitle?: string;
  readonly groupsFirst: boolean;
  readonly groupTags?: ReadonlyMap<string, readonly string[]>;
}): {
  readonly sections: readonly {
    readonly key?: string;
    readonly title: string;
    readonly tags?: readonly string[];
    readonly items: readonly R[];
  }[];
  readonly hasCustomHeadings: boolean;
} {
  const { items, getGroup, mapItem, groups, groupsFirst, groupTags } = options;
  if (items.length === 0) {
    return { sections: [], hasCustomHeadings: false };
  }

  const ungrouped: R[] = [];
  const buckets = new Map<string, R[]>();
  for (const item of items) {
    const key = getGroup(item);
    const mapped = mapItem(item);
    if (key) {
      getBucket(buckets, key).push(mapped);
    } else {
      ungrouped.push(mapped);
    }
  }

  const titleByKey = new Map(groups.map((g) => [g.key, g.title]));
  const groupSections = [...new Set([...titleByKey.keys(), ...buckets.keys()])]
    .filter((key) => (buckets.get(key)?.length ?? 0) > 0)
    .map((key) => {
      const tags = groupTags?.get(key);

      return {
        key,
        title: titleByKey.get(key) ?? key,
        ...(tags?.length ? { tags } : {}),
        items: buckets.get(key)!,
      };
    });

  const hasCustomHeadings = groupSections.length > 0;
  const fallbackTitle =
    hasCustomHeadings && options.groupedFallbackTitle
      ? options.groupedFallbackTitle
      : options.ungroupedTitle;
  const ungroupedSection =
    ungrouped.length > 0 ? [{ title: fallbackTitle, items: ungrouped }] : [];

  return {
    sections: groupsFirst
      ? [...groupSections, ...ungroupedSection]
      : [...ungroupedSection, ...groupSections],
    hasCustomHeadings,
  };
}

function buildUsage(
  node: CommandNode,
  name: string,
  hasVisibleChildren: boolean,
  hasOptions: boolean,
  hasDefaultCommand: boolean,
): HelpUsage {
  const hasRequiredAfterDd = node.args.some(
    (a) => a.afterDoubleDash && a.isRequired,
  );

  return {
    command: formatFullCommandName(name, node.fullPath),
    subcommand: hasVisibleChildren
      ? node.command?.run || hasDefaultCommand
        ? "optional"
        : "required"
      : "none",
    hasOptions,
    args: (node.command?.argTokens ?? []).map((token) =>
      token === DOUBLE_DASH
        ? {
            text: hasRequiredAfterDd ? DOUBLE_DASH : `[${DOUBLE_DASH}]`,
            kind: "double-dash",
            optional: !hasRequiredAfterDd,
          }
        : { text: token, kind: "arg", optional: token.startsWith("[") },
    ),
  };
}

export function formatCommandUsage(
  model: CliModel,
  commandPath: readonly string[],
): string | undefined {
  const node =
    commandPath.length > 0 ? model.tree.findNode(commandPath) : model.tree.root;
  if (!node) {
    return undefined;
  }

  return formatUsageLine(
    buildUsage(
      node,
      model.meta.name,
      model.tree.listVisibleChildren(node).length > 0,
      getCommandFlags(model, node, { includeBuiltins: true }).some(
        (f) => !f.hidden,
      ),
      Boolean(node.defaultChild),
    ),
  );
}

function resolveNodeGroup(
  node: CommandNode,
  tree: CommandTree,
  filter?: (node: CommandNode) => boolean,
): string | undefined {
  if (node.command?.group) {
    return node.command.group;
  }
  const children = tree
    .listVisibleChildren(node)
    .filter((child) => !filter || filter(child));
  const first =
    children.length > 0
      ? resolveNodeGroup(children[0], tree, filter)
      : undefined;

  return first &&
    children.every((child) => resolveNodeGroup(child, tree, filter) === first)
    ? first
    : undefined;
}

export async function buildHelpDocument(
  model: CliModel,
  node: CommandNode = model.tree.root,
  options?: BuildHelpDocumentOptions,
): Promise<HelpDocument> {
  const { meta, tree, globalFlags, groups } = model;
  const command = node.command;
  const isRoot = node.fullPath.length === 0;
  const filter = options?.filter;
  const visibleChildren = tree
    .listVisibleChildren(node)
    .filter((child) => !filter || filter(child));
  const orderedChildren = [
    ...visibleChildren.filter((child) => !child.command?.builtin),
    ...visibleChildren.filter((child) => Boolean(child.command?.builtin)),
  ];

  const visibleLocalFlags = node.localFlags.filter((f) => !f.hidden);
  const localNames = new Set(node.localFlags.map((f) => f.name));
  const visibleGlobalFlags = [
    ...(node.inheritGlobalFlags
      ? globalFlags.filter((f) => !f.hidden && !localNames.has(f.name))
      : []),
    ...node.builtinFlags.filter((f) => !f.hidden),
  ];

  const examplesSource =
    command?.examples ?? (isRoot ? meta.examples : undefined);
  const rawExamples = examplesSource
    ? await resolveAsyncValue(examplesSource, meta)
    : [];
  const notesSource = command?.notes ?? (isRoot ? meta.notes : undefined);
  const notes = notesSource ? await resolveAsyncValue(notesSource, meta) : [];

  const flagMap = new Map(
    getCommandFlags(model, node)
      .filter((f) => !f.hidden)
      .map((f) => [f.name, f] as const),
  );
  const visibleFlagGroups = new Set(
    [...visibleLocalFlags, ...visibleGlobalFlags]
      .map((f) => f.group)
      .filter((g): g is string => Boolean(g)),
  );
  const { flagTags, groupTags } = collectConstraintAnnotations(
    node.constraints,
    flagMap,
    visibleFlagGroups,
  );

  const commandGroupResult = groupItems({
    items: orderedChildren,
    getGroup: (child) => resolveNodeGroup(child, tree, filter),
    mapItem: (child) => ({
      name: child.name,
      aliases: child.aliases,
      description: child.command?.description,
      isDefault: child === node.defaultChild,
      deprecated: child.command?.deprecated,
    }),
    groups: groups.commands,
    ungroupedTitle: isRoot ? "Commands" : "Subcommands",
    groupedFallbackTitle: isRoot ? "Other Commands" : "Other Subcommands",
    groupsFirst: true,
  });
  const optionGroupResult = groupItems({
    items: visibleLocalFlags,
    getGroup: (f) => f.group,
    mapItem: (f) => buildOptionItem(f, flagTags.get(f.name)),
    groups: groups.flags,
    ungroupedTitle: "Options",
    groupsFirst: false,
    groupTags,
  });
  const globalOptionGroupResult = groupItems({
    items: visibleGlobalFlags,
    getGroup: (f) => f.group,
    mapItem: (f) => buildOptionItem(f, flagTags.get(f.name)),
    groups: groups.flags,
    ungroupedTitle: visibleLocalFlags.length > 0 ? "Global Options" : "Options",
    groupsFirst: false,
    groupTags,
  });

  return {
    header: {
      name: meta.name,
      commandPath: node.fullPath,
      version: formatVersion(meta.version),
      description: isRoot
        ? (command?.description ?? (meta.description || undefined))
        : command?.description,
      aliases: node.aliases,
    },
    usage: buildUsage(
      node,
      meta.name,
      visibleChildren.length > 0,
      visibleLocalFlags.length > 0 || visibleGlobalFlags.length > 0,
      Boolean(node.defaultChild),
    ),
    arguments: node.args.map(buildArgumentItem),
    commandGroups: commandGroupResult.sections,
    optionGroups: optionGroupResult.sections,
    globalOptionGroups: globalOptionGroupResult.sections,
    hasCustomCommandGroups: commandGroupResult.hasCustomHeadings,
    hasCustomOptionGroups: optionGroupResult.hasCustomHeadings,
    hasCustomGlobalOptionGroups: globalOptionGroupResult.hasCustomHeadings,
    examples: rawExamples.map((entry) =>
      typeof entry === "string"
        ? { command: entry }
        : {
            command: entry[0],
            description: entry[1]?.length ? entry[1] : undefined,
          },
    ),
    notes,
  };
}
