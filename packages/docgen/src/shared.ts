import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  Cli,
  CliModel,
  CommandNode,
  HelpCommandGroup,
  HelpDocument,
  HelpOptionItem,
  HelpUsage,
} from "clerc";
import { buildHelpDocument } from "clerc";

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

export interface DocPage {
  readonly node: CommandNode;
  readonly doc: HelpDocument;
  readonly fullName: string;
  readonly manPageName: string;
  readonly markdownBasename: string;
  readonly markdownAnchor: string;
}

export interface DocTree {
  readonly model: CliModel;
  readonly pages: readonly DocPage[];
  readonly byKey: ReadonlyMap<string, DocPage>;
}

export const pathKey = (commandPath: readonly string[]): string =>
  commandPath.join("\0");

export const formatFullCommandName = (
  cliName: string,
  commandPath: readonly string[],
): string =>
  commandPath.length > 0 ? `${cliName} ${commandPath.join(" ")}` : cliName;

const resolveModel = (source: DocgenSource): CliModel =>
  "buildModel" in source ? source.buildModel() : source;

function resolveNode(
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

const isVisibleNode = (node: CommandNode, options: DocgenOptions): boolean =>
  node.fullPath.length === 0 ||
  (!node.command?.hidden &&
    (Boolean(options.includeBuiltins) || !node.command?.builtin));

const isIncludedNode = (node: CommandNode, options: DocgenOptions): boolean =>
  isVisibleNode(node, options) &&
  (!options.filter || options.filter(node.fullPath));

function collectDocNodes(
  model: CliModel,
  options: DocgenOptions,
): readonly CommandNode[] {
  const nodes: CommandNode[] = [];
  function visit(node: CommandNode): void {
    if (!isVisibleNode(node, options)) {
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

function filterCommandGroups(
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

function sanitizeSlugPart(segment: string): string {
  const cleaned = segment
    .trim()
    .replace(/[^\p{L}\p{N}_.-]+/gu, "-")
    .replace(/^-+|-+$/g, "");

  return !cleaned || cleaned === "." || cleaned === ".." ? "command" : cleaned;
}

function slugifyHeading(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");

  return slug || "command";
}

const rawManPageName = (cliName: string, commandPath: readonly string[]) =>
  [cliName, ...commandPath].map(sanitizeSlugPart).join("-");

const rawMarkdownBasename = (commandPath: readonly string[]) =>
  commandPath.length === 0
    ? "index"
    : commandPath.map(sanitizeSlugPart).join("-");

function allocateUniqueFilenames(
  rawNames: readonly string[],
): readonly string[] {
  const reserved = new Set(rawNames.map((n) => n.toLowerCase()));
  const used = new Set<string>();

  return rawNames.map((base) => {
    if (!used.has(base.toLowerCase())) {
      used.add(base.toLowerCase());

      return base;
    }
    let suffix = 2;
    while (
      used.has(`${base}-${suffix}`.toLowerCase()) ||
      reserved.has(`${base}-${suffix}`.toLowerCase())
    ) {
      suffix += 1;
    }
    const unique = `${base}-${suffix}`;
    used.add(unique.toLowerCase());

    return unique;
  });
}

function allocateUniqueAnchors(
  rawAnchors: readonly string[],
): readonly string[] {
  const used = new Set<string>();

  return rawAnchors.map((base) => {
    let unique = base;
    let suffix = 1;
    while (used.has(unique)) {
      unique = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(unique);

    return unique;
  });
}

async function buildFilteredHelpDocument(
  model: CliModel,
  node: CommandNode,
  options: DocgenOptions,
): Promise<HelpDocument> {
  const raw = await buildHelpDocument(model, node);
  const commandGroups = filterCommandGroups(
    model,
    node,
    raw.commandGroups,
    options,
  );
  const usage: HelpUsage = {
    ...raw.usage,
    subcommand:
      commandGroups.length === 0
        ? "none"
        : node.command?.run || node.defaultChild
          ? "optional"
          : "required",
  };

  return { ...raw, usage, commandGroups };
}

export async function buildDocTree(
  source: DocgenSource,
  options: DocgenOptions = {},
): Promise<DocTree> {
  const model = resolveModel(source);
  const nodes = collectDocNodes(model, options);
  const fullNames = nodes.map((n) =>
    formatFullCommandName(model.meta.name, n.fullPath),
  );
  const manPageNames = allocateUniqueFilenames(
    nodes.map((n) => rawManPageName(model.meta.name, n.fullPath)),
  );
  const markdownBasenames = allocateUniqueFilenames(
    nodes.map((n) => rawMarkdownBasename(n.fullPath)),
  );
  const markdownAnchors = allocateUniqueAnchors(fullNames.map(slugifyHeading));
  const docs = await Promise.all(
    nodes.map((node) => buildFilteredHelpDocument(model, node, options)),
  );

  const pages: DocPage[] = nodes.map((node, i) => ({
    node,
    doc: docs[i],
    fullName: fullNames[i],
    manPageName: manPageNames[i],
    markdownBasename: markdownBasenames[i],
    markdownAnchor: markdownAnchors[i],
  }));

  return {
    model,
    pages,
    byKey: new Map(pages.map((p) => [pathKey(p.node.fullPath), p])),
  };
}

export async function resolveDocPage(
  source: DocgenSource,
  commandPath: readonly string[] = [],
  options: DocgenOptions = {},
): Promise<{ readonly tree: DocTree; readonly page: DocPage }> {
  const model = resolveModel(source);
  const node = resolveNode(model, commandPath);
  const tree = await buildDocTree(model, options);
  const existing = tree.byKey.get(pathKey(node.fullPath));
  if (existing) {
    return { tree, page: existing };
  }

  const fullName = formatFullCommandName(model.meta.name, node.fullPath);

  return {
    tree,
    page: {
      node,
      doc: await buildFilteredHelpDocument(model, node, options),
      fullName,
      manPageName: rawManPageName(model.meta.name, node.fullPath),
      markdownBasename: rawMarkdownBasename(node.fullPath),
      markdownAnchor: slugifyHeading(fullName),
    },
  };
}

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
