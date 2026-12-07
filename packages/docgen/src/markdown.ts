import type {
  CliModel,
  CommandNode,
  HelpDocument,
  HelpOptionGroup,
} from "clerc";
import { buildHelpDocument } from "clerc";

import type { DocgenOptions, DocgenSource, GeneratedDocFile } from "./shared";
import {
  collectDocNodes,
  filterCommandGroups,
  formatDeprecationText,
  formatOptionMeta,
  formatOptionSpec,
  formatUsageLine,
  hasCustomGroupHeadings,
  resolveModel,
  resolveNode,
  sanitizeSlugPart,
  writeDocFiles,
} from "./shared";

export interface MarkdownOptions extends DocgenOptions {
  /**
   * Prepend YAML frontmatter. Pass `true` for `{ title, description }` or a
   * callback returning custom frontmatter fields.
   *
   * @default false
   */
  readonly frontmatter?:
    boolean | ((doc: HelpDocument) => Readonly<Record<string, unknown>>);
  /**
   * Top-level heading level (`1` = `#`, `2` = `##`, ...).
   *
   * @default 1
   */
  readonly headingLevel?: number;
  /**
   * File extension used for generated filenames and multi-page cross-links.
   *
   * @default ".md"
   */
  readonly fileExtension?: string;
}

type LinkResolver = (commandPath: readonly string[]) => string | undefined;

const heading = (level: number, text: string): string =>
  `${"#".repeat(Math.min(6, Math.max(1, Math.floor(level))))} ${text}`;

const escapeCell = (text: string): string =>
  text.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");

function inlineCode(text: string): string {
  if (!text.includes("`")) {
    return `\`${text}\``;
  }
  const padded =
    text.startsWith("`") || text.endsWith("`") ? ` ${text} ` : text;

  return `\`\`${padded}\`\``;
}

const inlineCodeCell = (text: string): string =>
  inlineCode(text.replace(/\|/g, "\\|"));

const slugifyHeading = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");

function formatMarkdownFilename(
  commandPath: readonly string[],
  extension = ".md",
): string {
  const base =
    commandPath.length === 0
      ? "index"
      : commandPath.map(sanitizeSlugPart).join("-");

  return `${base}${extension}`;
}

const fullCommandName = (doc: HelpDocument): string =>
  doc.header.commandPath.length > 0
    ? `${doc.header.name} ${doc.header.commandPath.join(" ")}`
    : doc.header.name;

function renderFrontmatter(
  doc: HelpDocument,
  option: MarkdownOptions["frontmatter"],
): string {
  if (!option) {
    return "";
  }
  const fields =
    typeof option === "function"
      ? option(doc)
      : {
          title: fullCommandName(doc),
          ...(doc.header.description
            ? { description: doc.header.description }
            : {}),
        };
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    return "";
  }
  const rows = entries.map(([key, val]) =>
    typeof val === "boolean" || typeof val === "number"
      ? `${key}: ${String(val)}`
      : `${key}: ${JSON.stringify(val)}`,
  );

  return `---\n${rows.join("\n")}\n---\n\n`;
}

function renderOptionGroupsMd(
  sections: string[],
  groups: readonly HelpOptionGroup[],
  baseLevel: number,
  fallbackTitle: string,
): void {
  if (groups.length === 0) {
    return;
  }

  const multipleGroups = hasCustomGroupHeadings(groups, [
    "Options",
    "Global Options",
  ]);
  if (multipleGroups) {
    sections.push(heading(baseLevel, fallbackTitle));
  }

  for (const group of groups) {
    const groupLevel = multipleGroups ? baseLevel + 1 : baseLevel;
    const tagSuffix = group.tags?.length ? ` (${group.tags.join(", ")})` : "";
    sections.push(
      heading(groupLevel, `${group.title}${tagSuffix}`),
      [
        "| Option | Description |",
        "| --- | --- |",
        ...group.items.map((opt) => {
          const spec = inlineCodeCell(formatOptionSpec(opt));
          const meta = formatOptionMeta(opt);
          const desc = [
            ...(opt.description ? [escapeCell(opt.description)] : []),
            ...(meta.length > 0 ? [`_${escapeCell(meta.join("; "))}_`] : []),
          ].join(" ");

          return `| ${spec} | ${desc} |`;
        }),
      ].join("\n"),
    );
  }
}

function renderMarkdownBody(
  model: CliModel,
  node: CommandNode,
  doc: HelpDocument,
  options: MarkdownOptions,
  linkResolver?: LinkResolver,
): string {
  const baseLevel = options.headingLevel ?? 1;
  const sections: string[] = [
    heading(baseLevel, inlineCode(fullCommandName(doc))),
  ];

  if (doc.header.description) {
    sections.push(doc.header.description);
  }
  if (doc.header.aliases.length > 0) {
    sections.push(
      `**Aliases:** ${doc.header.aliases.map(inlineCode).join(", ")}`,
    );
  }
  const dep = formatDeprecationText(node.command?.deprecated);
  if (dep) {
    sections.push(`> **Warning:** ${dep}.`);
  }

  sections.push(
    heading(baseLevel + 1, "Usage"),
    `\`\`\`sh\n${formatUsageLine(doc.usage)}\n\`\`\``,
  );

  if (doc.arguments.length > 0) {
    sections.push(
      heading(baseLevel + 1, "Arguments"),
      [
        "| Argument | Type | Default | Env | Description |",
        "| --- | --- | --- | --- | --- |",
        ...doc.arguments.map(
          (arg) =>
            `| ${inlineCodeCell(arg.token)} | ${arg.typeLabel ? inlineCodeCell(arg.typeLabel) : "—"} | ${arg.defaultText ? inlineCodeCell(arg.defaultText) : "—"} | ${arg.env ? inlineCodeCell(arg.env) : "—"} | ${arg.description ? escapeCell(arg.description) : ""} |`,
        ),
      ].join("\n"),
    );
  }

  const commandGroups = filterCommandGroups(
    model,
    node,
    doc.commandGroups,
    options,
  );
  if (commandGroups.length > 0) {
    const multipleGroups = hasCustomGroupHeadings(commandGroups, [
      "Commands",
      "Subcommands",
    ]);
    if (multipleGroups) {
      sections.push(
        heading(
          baseLevel + 1,
          node.fullPath.length === 0 ? "Commands" : "Subcommands",
        ),
      );
    }

    for (const group of commandGroups) {
      const groupLevel = multipleGroups ? baseLevel + 2 : baseLevel + 1;
      sections.push(
        heading(groupLevel, group.title),
        [
          "| Command | Description |",
          "| --- | --- |",
          ...group.items.map((item) => {
            const href = linkResolver?.([...node.fullPath, item.name]);
            const nameCell = href
              ? `[${inlineCode(item.name)}](${href})`
              : inlineCode(item.name);
            const aliasText =
              item.aliases.length > 0
                ? ` (${item.aliases.map(inlineCode).join(", ")})`
                : "";
            const badges = [
              ...(item.isDefault ? ["default"] : []),
              ...(item.deprecated
                ? [formatDeprecationText(item.deprecated)]
                : []),
            ];
            const desc = [
              ...(item.description ? [escapeCell(item.description)] : []),
              ...(badges.length > 0
                ? [`_${escapeCell(badges.join("; "))}_`]
                : []),
            ].join(" ");

            return `| ${nameCell}${aliasText} | ${desc} |`;
          }),
        ].join("\n"),
      );
    }
  }

  renderOptionGroupsMd(sections, doc.optionGroups, baseLevel + 1, "Options");
  if (doc.globalOptionGroups.length > 0) {
    renderOptionGroupsMd(
      sections,
      doc.globalOptionGroups,
      baseLevel + 1,
      doc.optionGroups.length > 0 ? "Global Options" : "Options",
    );
  }

  if (doc.examples.length > 0) {
    sections.push(heading(baseLevel + 1, "Examples"));
    for (const example of doc.examples) {
      if (example.description) {
        sections.push(example.description);
      }
      sections.push(`\`\`\`sh\n${example.command}\n\`\`\``);
    }
  }

  if (doc.notes.length > 0) {
    sections.push(
      heading(baseLevel + 1, "Notes"),
      doc.notes.map((n) => `- ${n}`).join("\n"),
    );
  }

  return `${sections.join("\n\n")}\n`;
}

export async function renderMarkdown(
  source: DocgenSource,
  commandPath: readonly string[] = [],
  options: MarkdownOptions = {},
): Promise<string> {
  const model = resolveModel(source);
  const node = resolveNode(model, commandPath);
  const doc = await buildHelpDocument(model, node);

  return `${renderFrontmatter(doc, options.frontmatter)}${renderMarkdownBody(model, node, doc, options)}`;
}

export async function renderSingleMarkdown(
  source: DocgenSource,
  options: MarkdownOptions = {},
): Promise<string> {
  const model = resolveModel(source);
  const nodes = collectDocNodes(model, options);
  const baseLevel = options.headingLevel ?? 1;

  const anchorByKey = new Map(
    nodes.map((node) => {
      const name =
        node.fullPath.length > 0
          ? `${model.meta.name} ${node.fullPath.join(" ")}`
          : model.meta.name;

      return [node.fullPath.join(" "), `#${slugifyHeading(name)}`] as const;
    }),
  );
  const linkResolver: LinkResolver = (commandPath) =>
    anchorByKey.get(commandPath.join(" "));

  const docs = await Promise.all(
    nodes.map((node) => buildHelpDocument(model, node)),
  );
  const prefix = docs[0] ? renderFrontmatter(docs[0], options.frontmatter) : "";
  const parts = nodes.map((node, i) =>
    renderMarkdownBody(
      model,
      node,
      docs[i],
      {
        ...options,
        headingLevel: i === 0 ? baseLevel : Math.min(6, baseLevel + 1),
      },
      linkResolver,
    ).trimEnd(),
  );

  return `${prefix}${parts.join("\n\n---\n\n")}\n`;
}

export async function buildMarkdownDocs(
  source: DocgenSource,
  options: MarkdownOptions = {},
): Promise<readonly GeneratedDocFile[]> {
  const model = resolveModel(source);
  const extension = options.fileExtension ?? ".md";
  const nodes = collectDocNodes(model, options);

  const fileByKey = new Map(
    nodes.map((node) => [
      node.fullPath.join(" "),
      formatMarkdownFilename(node.fullPath, extension),
    ]),
  );
  const linkResolver: LinkResolver = (commandPath) => {
    const target = fileByKey.get(commandPath.join(" "));

    return target ? `./${target}` : undefined;
  };

  return Promise.all(
    nodes.map(async (node) => {
      const doc = await buildHelpDocument(model, node);

      return {
        filename: formatMarkdownFilename(node.fullPath, extension),
        commandPath: node.fullPath,
        content: `${renderFrontmatter(doc, options.frontmatter)}${renderMarkdownBody(model, node, doc, options, linkResolver)}`,
      };
    }),
  );
}

export const generateMarkdownDocs = async (
  source: DocgenSource,
  outDir: string,
  options: MarkdownOptions = {},
): Promise<readonly string[]> =>
  writeDocFiles(await buildMarkdownDocs(source, options), outDir);
