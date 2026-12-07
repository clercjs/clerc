import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  Cli,
  CliModel,
  CommandNode,
  HelpCommandGroup,
  HelpOptionItem,
  HelpUsage,
} from "clerc";

export type DocgenSource = Cli | CliModel;

export interface DocgenOptions {
  /**
   * Include built-in commands such as `help`.
   *
   * @default false
   */
  readonly includeBuiltins?: boolean;
  /**
   * Optional predicate selecting which command paths generate pages. The root
   * command has path `[]`.
   */
  readonly filter?: (commandPath: readonly string[]) => boolean;
}

export interface GeneratedDocFile {
  readonly filename: string;
  readonly commandPath: readonly string[];
  readonly content: string;
}

export const resolveModel = (source: DocgenSource): CliModel =>
  "buildModel" in source ? source.buildModel() : source;

export function resolveNode(
  model: CliModel,
  commandPath: readonly string[] = [],
): CommandNode {
  if (commandPath.length === 0) {
    return model.tree.root;
  }
  const node = model.tree.findNode(commandPath);
  if (!node) {
    throw new Error(
      `Command "${commandPath.join(" ")}" was not found in CLI "${model.meta.name}".`,
    );
  }

  return node;
}

export function isIncludedNode(
  node: CommandNode,
  options: DocgenOptions,
): boolean {
  if (node.fullPath.length > 0) {
    if (node.command?.hidden) {
      return false;
    }
    if (!options.includeBuiltins && node.command?.builtin) {
      return false;
    }
  }

  return !options.filter || options.filter(node.fullPath);
}

export function collectDocNodes(
  model: CliModel,
  options: DocgenOptions = {},
): readonly CommandNode[] {
  const nodes: CommandNode[] = [];

  function visit(node: CommandNode): void {
    const isRoot = node.fullPath.length === 0;
    if (
      !isRoot &&
      (node.command?.hidden ||
        (!options.includeBuiltins && node.command?.builtin))
    ) {
      return;
    }
    if (!options.filter || options.filter(node.fullPath)) {
      nodes.push(node);
    }
    for (const child of model.tree.listVisibleChildren(node)) {
      visit(child);
    }
  }

  visit(model.tree.root);

  return nodes;
}

export function filterCommandGroups(
  model: CliModel,
  parent: CommandNode,
  groups: readonly HelpCommandGroup[],
  options: DocgenOptions,
): readonly HelpCommandGroup[] {
  const result: HelpCommandGroup[] = [];
  for (const group of groups) {
    const items = group.items.filter((item) => {
      const child = model.tree.findNode([...parent.fullPath, item.name]);

      return child ? isIncludedNode(child, options) : true;
    });
    if (items.length > 0) {
      result.push({ ...group, items });
    }
  }

  return result;
}

export const sanitizeSlugPart = (segment: string): string =>
  segment.trim().replace(/[^\w.-]+/g, "-");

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

export function formatOptionSpec(opt: HelpOptionItem): string {
  const names = [
    ...(opt.short ? [`-${opt.short}`] : []),
    opt.negatedName ?? opt.longName,
    ...opt.aliases,
  ];
  let spec = names.join(", ");
  if (opt.placeholder) {
    spec += opt.optionalValue ? `[=${opt.placeholder}]` : ` ${opt.placeholder}`;
  }

  return spec;
}

export function formatDeprecationText(deprecated?: boolean | string): string {
  if (!deprecated) {
    return "";
  }

  return typeof deprecated === "string"
    ? `deprecated: ${deprecated}`
    : "deprecated";
}

export function formatOptionMeta(opt: HelpOptionItem): readonly string[] {
  const tags: string[] = [];
  if (opt.required) {
    tags.push("required");
  }
  if (opt.defaultText !== undefined) {
    tags.push(`default: ${opt.defaultText}`);
  }
  if (opt.env) {
    tags.push(`env: ${opt.env}`);
  }
  if (opt.constraints) {
    tags.push(...opt.constraints);
  }
  const dep = formatDeprecationText(opt.deprecated);
  if (dep) {
    tags.push(dep);
  }

  return tags;
}

export const hasCustomGroupHeadings = (
  groups: readonly { readonly title: string }[],
  defaultTitles: readonly string[],
): boolean => groups.length > 1 || !defaultTitles.includes(groups[0].title);

export async function writeDocFiles(
  files: readonly GeneratedDocFile[],
  outDir: string,
): Promise<readonly string[]> {
  await mkdir(outDir, { recursive: true });

  return Promise.all(
    files.map(async (file) => {
      const filePath = join(outDir, file.filename);
      await writeFile(filePath, file.content, "utf8");

      return filePath;
    }),
  );
}
