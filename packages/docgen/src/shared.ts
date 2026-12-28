import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  Cli,
  CliModel,
  CommandNode,
  HelpArgumentItem,
  HelpCommandItem,
  HelpDocument,
  HelpOptionItem,
} from "clerc";
import { buildHelpDocument } from "clerc";
import { formatDeprecationText, formatFullCommandName } from "clerc/tooling";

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

export interface DocPageMeta {
  readonly node: CommandNode;
  readonly fullName: string;
  readonly manPageName: string;
  readonly markdownBasename: string;
  readonly markdownAnchor: string;
}

export interface DocPage extends DocPageMeta {
  readonly doc: HelpDocument;
}

export interface DocIndex {
  readonly model: CliModel;
  readonly entries: readonly DocPageMeta[];
  readonly byKey: ReadonlyMap<string, DocPageMeta>;
}

export const pathKey = (commandPath: readonly string[]): string =>
  commandPath.join("\0");

const resolveModel = (source: DocgenSource): CliModel =>
  "buildModel" in source ? source.buildModel() : source;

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

function sanitizeSlugPart(segment: string): string {
  const cleaned = segment
    .trim()
    .replace(/[^\p{L}\p{N}_.-]+/gu, "-")
    .replace(/^-+|-+$/g, "");

  return !cleaned || cleaned === "." || cleaned === ".." ? "command" : cleaned;
}

const slugifyHeading = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-") || "command";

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

export function buildDocIndex(
  source: DocgenSource,
  options: DocgenOptions = {},
): DocIndex {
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

  const entries: DocPageMeta[] = nodes.map((node, i) => ({
    node,
    fullName: fullNames[i],
    manPageName: manPageNames[i],
    markdownBasename: markdownBasenames[i],
    markdownAnchor: markdownAnchors[i],
  }));

  return {
    model,
    entries,
    byKey: new Map(
      entries.map((entry) => [pathKey(entry.node.fullPath), entry]),
    ),
  };
}

const loadDocPage = async (
  model: CliModel,
  meta: DocPageMeta,
  options: DocgenOptions,
): Promise<DocPage> => ({
  ...meta,
  doc: await buildHelpDocument(model, meta.node, {
    filter: (child) => isIncludedNode(child, options),
  }),
});

export async function buildDocPages(
  source: DocgenSource,
  options: DocgenOptions = {},
): Promise<{ readonly index: DocIndex; readonly pages: readonly DocPage[] }> {
  const index = buildDocIndex(source, options);
  const pages = await Promise.all(
    index.entries.map((entry) => loadDocPage(index.model, entry, options)),
  );

  return { index, pages };
}

export async function resolveDocPage(
  source: DocgenSource,
  commandPath: readonly string[] = [],
  options: DocgenOptions = {},
): Promise<{ readonly index: DocIndex; readonly page: DocPage }> {
  const model = resolveModel(source);
  const node =
    commandPath.length === 0
      ? model.tree.root
      : model.tree.findNode(commandPath);
  if (!node) {
    throw new Error(
      `Command "${commandPath.join(" ")}" was not found in CLI "${model.meta.name}".`,
    );
  }

  const index = buildDocIndex(model, options);
  const fullName = formatFullCommandName(model.meta.name, node.fullPath);
  const meta: DocPageMeta = index.byKey.get(pathKey(node.fullPath)) ?? {
    node,
    fullName,
    manPageName: rawManPageName(model.meta.name, node.fullPath),
    markdownBasename: rawMarkdownBasename(node.fullPath),
    markdownAnchor: slugifyHeading(fullName),
  };

  return { index, page: await loadDocPage(model, meta, options) };
}

export function formatOptionSpec(opt: HelpOptionItem): string {
  const spec = [
    ...(opt.short ? [`-${opt.short}`] : []),
    opt.negatedName ?? opt.longName,
    ...opt.aliases,
  ].join(", ");

  return opt.placeholder
    ? `${spec}${opt.optionalValue ? `[=${opt.placeholder}]` : ` ${opt.placeholder}`}`
    : spec;
}

export const formatArgumentMeta = (
  arg: HelpArgumentItem,
): readonly string[] => [
  ...(arg.typeLabel ? [arg.typeLabel] : []),
  ...(arg.defaultText === undefined ? [] : [`default: ${arg.defaultText}`]),
  ...(arg.env ? [`env: ${arg.env}`] : []),
];

export function formatCommandBadges(item: HelpCommandItem): readonly string[] {
  const dep = formatDeprecationText(item.deprecated);

  return [...(item.isDefault ? ["default"] : []), ...(dep ? [dep] : [])];
}

export function formatOptionMeta(opt: HelpOptionItem): readonly string[] {
  const dep = formatDeprecationText(opt.deprecated);

  return [
    ...(opt.required ? ["required"] : []),
    ...(opt.defaultText === undefined ? [] : [`default: ${opt.defaultText}`]),
    ...(opt.env ? [`env: ${opt.env}`] : []),
    ...(opt.constraints ?? []),
    ...(dep ? [dep] : []),
  ];
}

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
