import type { HelpDocument, HelpOptionGroup } from "clerc";

import type {
  DocPage,
  DocgenOptions,
  DocgenSource,
  GeneratedDocFile,
} from "./shared";
import {
  buildDocTree,
  formatDeprecationText,
  formatFullCommandName,
  formatOptionMeta,
  formatOptionSpec,
  formatUsageLine,
  hasCustomGroupHeadings,
  pathKey,
  resolveDocPage,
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

const SAFE_YAML_KEY_RE = /^[A-Z_][\w-]*$/i;

const heading = (level: number, text: string): string =>
  `${"#".repeat(Math.min(6, Math.max(1, Math.floor(level))))} ${text.replace(/[\r\n]+/g, " ")}`;

const maxBacktickRun = (text: string): number =>
  (text.match(/`+/g) ?? []).reduce((max, m) => Math.max(max, m.length), 0);

function codeFence(code: string, lang = ""): string {
  const fence = "`".repeat(Math.max(3, maxBacktickRun(code) + 1));

  return `${fence}${lang}\n${code}\n${fence}`;
}

function inlineCode(text: string): string {
  const delim = "`".repeat(maxBacktickRun(text) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";

  return `${delim}${pad}${text}${pad}${delim}`;
}

const escapeTablePipes = (text: string): string =>
  text.replace(/(\\*)\|/g, "$1$1\\|");

const escapeCell = (text: string): string =>
  escapeTablePipes(text).replace(/\r?\n/g, "<br>");

const escapeMetaCell = (text: string): string =>
  escapeCell(text).replace(/(\\*)(_)/g, "$1$1\\_");

const inlineCodeCell = (text: string): string =>
  inlineCode(escapeTablePipes(text.replace(/\r?\n/g, " ")));

function formatListItem(text: string): string {
  const [first = "", ...rest] = text.split(/\r?\n/);

  return [
    `- ${first}`,
    ...rest.map((line) => (line.length > 0 ? `  ${line}` : "")),
  ].join("\n");
}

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
          title: formatFullCommandName(doc.header.name, doc.header.commandPath),
          ...(doc.header.description
            ? { description: doc.header.description }
            : {}),
        };
  const rows = Object.entries(fields).flatMap(([key, val]) => {
    const serialized = JSON.stringify(val);

    return serialized === undefined
      ? []
      : [
          `${SAFE_YAML_KEY_RE.test(key) ? key : JSON.stringify(key)}: ${serialized}`,
        ];
  });

  return rows.length > 0 ? `---\n${rows.join("\n")}\n---\n\n` : "";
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
            ...(meta.length > 0
              ? [`_${escapeMetaCell(meta.join("; "))}_`]
              : []),
          ].join(" ");

          return `| ${spec} | ${desc} |`;
        }),
      ].join("\n"),
    );
  }
}

function renderPageMarkdown(
  page: DocPage,
  options: MarkdownOptions,
  linkResolver?: LinkResolver,
): string {
  const { node, doc, fullName } = page;
  const baseLevel = options.headingLevel ?? 1;
  const sections: string[] = [heading(baseLevel, inlineCode(fullName))];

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
    sections.push(
      `${dep
        .split(/\r?\n/)
        .map((line, i) => (i === 0 ? `> **Warning:** ${line}` : `> ${line}`))
        .join("\n")}.`,
    );
  }

  sections.push(
    heading(baseLevel + 1, "Usage"),
    codeFence(formatUsageLine(doc.usage), "sh"),
  );

  if (doc.arguments.length > 0) {
    sections.push(
      heading(baseLevel + 1, "Arguments"),
      [
        "| Argument | Type | Default | Env | Description |",
        "| --- | --- | --- | --- | --- |",
        ...doc.arguments.map(
          (arg) =>
            `| ${inlineCodeCell(arg.token)} | ${arg.typeLabel ? inlineCodeCell(arg.typeLabel) : "—"} | ${arg.defaultText === undefined ? "—" : inlineCodeCell(arg.defaultText)} | ${arg.env ? inlineCodeCell(arg.env) : "—"} | ${arg.description ? escapeCell(arg.description) : ""} |`,
        ),
      ].join("\n"),
    );
  }

  if (doc.commandGroups.length > 0) {
    const multipleGroups = hasCustomGroupHeadings(doc.commandGroups, [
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

    for (const group of doc.commandGroups) {
      const groupLevel = multipleGroups ? baseLevel + 2 : baseLevel + 1;
      sections.push(
        heading(groupLevel, group.title),
        [
          "| Command | Description |",
          "| --- | --- |",
          ...group.items.map((item) => {
            const href = linkResolver?.([...node.fullPath, item.name]);
            const nameCell = href
              ? `[${inlineCodeCell(item.name)}](${href})`
              : inlineCodeCell(item.name);
            const aliasText =
              item.aliases.length > 0
                ? ` (${item.aliases.map(inlineCodeCell).join(", ")})`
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
                ? [`_${escapeMetaCell(badges.join("; "))}_`]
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
      sections.push(codeFence(example.command, "sh"));
    }
  }

  if (doc.notes.length > 0) {
    sections.push(
      heading(baseLevel + 1, "Notes"),
      doc.notes.map(formatListItem).join("\n"),
    );
  }

  return `${sections.join("\n\n")}\n`;
}

export async function renderMarkdown(
  source: DocgenSource,
  commandPath: readonly string[] = [],
  options: MarkdownOptions = {},
): Promise<string> {
  const { page } = await resolveDocPage(source, commandPath, options);

  return `${renderFrontmatter(page.doc, options.frontmatter)}${renderPageMarkdown(page, options)}`;
}

export async function renderSingleMarkdown(
  source: DocgenSource,
  options: MarkdownOptions = {},
): Promise<string> {
  const tree = await buildDocTree(source, options);
  if (tree.pages.length === 0) {
    return "";
  }

  const baseLevel = options.headingLevel ?? 1;
  const hasRoot = tree.pages.some((p) => p.node.fullPath.length === 0);
  const childLevel = hasRoot ? Math.min(6, baseLevel + 1) : baseLevel;
  const linkResolver: LinkResolver = (commandPath) => {
    const target = tree.byKey.get(pathKey(commandPath));

    return target ? `#${target.markdownAnchor}` : undefined;
  };

  const prefix = renderFrontmatter(tree.pages[0].doc, options.frontmatter);
  const parts = tree.pages.map((page) =>
    renderPageMarkdown(
      page,
      {
        ...options,
        headingLevel: page.node.fullPath.length === 0 ? baseLevel : childLevel,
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
  const tree = await buildDocTree(source, options);
  const extension = options.fileExtension ?? ".md";
  const linkResolver: LinkResolver = (commandPath) => {
    const target = tree.byKey.get(pathKey(commandPath));

    return target ? `./${target.markdownBasename}${extension}` : undefined;
  };

  return tree.pages.map((page) => ({
    filename: `${page.markdownBasename}${extension}`,
    commandPath: page.node.fullPath,
    content: `${renderFrontmatter(page.doc, options.frontmatter)}${renderPageMarkdown(page, options, linkResolver)}`,
  }));
}

export const generateMarkdownDocs = async (
  source: DocgenSource,
  outDir: string,
  options: MarkdownOptions = {},
): Promise<readonly string[]> =>
  writeDocFiles(await buildMarkdownDocs(source, options), outDir);
