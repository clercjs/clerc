import type {
  CliModel,
  CommandNode,
  HelpArgumentItem,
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
  hasCustomGroupHeadings,
  isIncludedNode,
  resolveModel,
  resolveNode,
  sanitizeSlugPart,
  writeDocFiles,
} from "./shared";

export interface ManOptions extends DocgenOptions {
  /**
   * Unix manual section number.
   *
   * @default 1
   */
  readonly section?: number;
  /**
   * Date displayed in the page footer (defaults to today's `YYYY-MM-DD`).
   */
  readonly date?: string;
  /**
   * Source label displayed in the left footer (defaults to `<name> <version>`).
   */
  readonly source?: string;
  /**
   * Manual title displayed in the center header.
   *
   * @default "User Commands"
   */
  readonly manual?: string;
  /**
   * Optional authors list rendered in an `AUTHORS` section.
   */
  readonly authors?: readonly string[];
  /**
   * Optional homepage URL included in `SEE ALSO`.
   */
  readonly homepage?: string;
}

const escapeRoff = (text: string): string =>
  text.replace(/\\/g, "\\\\").replace(/-/g, "\\-");

function escapeRoffLine(text: string): string {
  const escaped = escapeRoff(text);

  return escaped.startsWith(".") || escaped.startsWith("'")
    ? `\\&${escaped}`
    : escaped;
}

const escapeRoffParagraph = (text: string): string =>
  text.split(/\r?\n/).map(escapeRoffLine).join("\n");

const quoteHeaderArg = (text: string): string =>
  `"${escapeRoff(text).replace(/"/g, '""')}"`;

const formatManPageName = (
  cliName: string,
  commandPath: readonly string[],
): string => [cliName, ...commandPath].map(sanitizeSlugPart).join("-");

function formatArgumentMeta(arg: HelpArgumentItem): readonly string[] {
  const tags: string[] = [];
  if (arg.typeLabel) {
    tags.push(arg.typeLabel);
  }
  if (arg.defaultText !== undefined) {
    tags.push(`default: ${arg.defaultText}`);
  }
  if (arg.env) {
    tags.push(`env: ${arg.env}`);
  }

  return tags;
}

function collectEnvVars(doc: HelpDocument): readonly {
  readonly env: string;
  readonly target: string;
  readonly description?: string;
}[] {
  const seen = new Set<string>();
  const entries: {
    readonly env: string;
    readonly target: string;
    readonly description?: string;
  }[] = [];

  for (const arg of doc.arguments) {
    if (arg.env && !seen.has(arg.env)) {
      seen.add(arg.env);
      entries.push({
        env: arg.env,
        target: arg.token,
        description: arg.description,
      });
    }
  }
  for (const group of [...doc.optionGroups, ...doc.globalOptionGroups]) {
    for (const opt of group.items) {
      if (opt.env && !seen.has(opt.env)) {
        seen.add(opt.env);
        entries.push({
          env: opt.env,
          target: opt.longName,
          description: opt.description,
        });
      }
    }
  }

  return entries;
}

function formatRoffUsage(doc: HelpDocument): string {
  const parts = [`\\fB${escapeRoff(doc.usage.command)}\\fR`];
  if (doc.usage.subcommand === "required") {
    parts.push("\\fI<command>\\fR");
  } else if (doc.usage.subcommand === "optional") {
    parts.push("[\\fIcommand\\fR]");
  }
  if (doc.usage.hasOptions) {
    parts.push("[\\fIoptions\\fR]");
  }
  for (const arg of doc.usage.args) {
    parts.push(
      arg.kind === "double-dash"
        ? escapeRoff(arg.text)
        : `\\fI${escapeRoff(arg.text)}\\fR`,
    );
  }

  return parts.join(" ");
}

function pushTaggedTerm(
  lines: string[],
  term: string,
  description: string | undefined,
  meta: readonly string[],
): void {
  lines.push(".TP", term);
  const body: string[] = [];
  if (description) {
    body.push(escapeRoffParagraph(description));
  }
  if (meta.length > 0) {
    body.push(`[${escapeRoff(meta.join("; "))}]`);
  }
  lines.push(body.length > 0 ? body.join("\n") : "\\&");
}

function renderOptionGroupsRoff(
  lines: string[],
  groups: readonly HelpOptionGroup[],
  sectionTitle: string,
): void {
  if (groups.length === 0) {
    return;
  }

  lines.push(`.SH ${sectionTitle}`);
  const useSubheadings = hasCustomGroupHeadings(groups, [
    "Options",
    "Global Options",
  ]);

  for (const group of groups) {
    if (useSubheadings || group.tags?.length) {
      const suffix = group.tags?.length ? ` (${group.tags.join(", ")})` : "";
      lines.push(`.SS ${escapeRoffLine(`${group.title}${suffix}`)}`);
    }
    for (const opt of group.items) {
      pushTaggedTerm(
        lines,
        `\\fB${escapeRoff(formatOptionSpec(opt))}\\fR`,
        opt.description,
        formatOptionMeta(opt),
      );
    }
  }
}

async function renderNodeManPage(
  model: CliModel,
  node: CommandNode,
  options: ManOptions,
): Promise<string> {
  const doc = await buildHelpDocument(model, node);
  const section = options.section ?? 1;
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const sourceLabel =
    options.source ??
    [doc.header.name, doc.header.version].filter(Boolean).join(" ");
  const manual = options.manual ?? "User Commands";
  const pageName = formatManPageName(doc.header.name, doc.header.commandPath);

  const lines: string[] = [
    `.TH ${quoteHeaderArg(pageName.toUpperCase())} ${quoteHeaderArg(String(section))} ${quoteHeaderArg(date)} ${quoteHeaderArg(sourceLabel)} ${quoteHeaderArg(manual)}`,
    ".SH NAME",
    doc.header.description
      ? `${escapeRoff(pageName)} \\- ${escapeRoff(doc.header.description.replace(/\s+/g, " ").trim())}`
      : escapeRoff(pageName),
    ".SH SYNOPSIS",
    formatRoffUsage(doc),
  ];

  const descParts: string[] = [];
  if (doc.header.description) {
    descParts.push(escapeRoffParagraph(doc.header.description));
  }
  if (doc.header.aliases.length > 0) {
    descParts.push(
      `Aliases: ${doc.header.aliases.map((a) => `\\fB${escapeRoff(a)}\\fR`).join(", ")}`,
    );
  }
  const cmdDeprecation = formatDeprecationText(node.command?.deprecated);
  if (cmdDeprecation) {
    descParts.push(`\\fBNote:\\fR ${escapeRoff(cmdDeprecation)}.`);
  }
  if (descParts.length > 0) {
    lines.push(".SH DESCRIPTION", descParts.join("\n.PP\n"));
  }

  if (doc.arguments.length > 0) {
    lines.push(".SH ARGUMENTS");
    for (const arg of doc.arguments) {
      pushTaggedTerm(
        lines,
        `\\fI${escapeRoff(arg.token)}\\fR`,
        arg.description,
        formatArgumentMeta(arg),
      );
    }
  }

  const commandGroups = filterCommandGroups(
    model,
    node,
    doc.commandGroups,
    options,
  );
  if (commandGroups.length > 0) {
    lines.push(
      `.SH ${node.fullPath.length === 0 ? "COMMANDS" : "SUBCOMMANDS"}`,
    );
    const useSubheadings = hasCustomGroupHeadings(commandGroups, [
      "Commands",
      "Subcommands",
    ]);

    for (const group of commandGroups) {
      if (useSubheadings) {
        lines.push(`.SS ${escapeRoffLine(group.title)}`);
      }
      for (const item of group.items) {
        const names = [item.name, ...item.aliases]
          .map((n) => `\\fB${escapeRoff(n)}\\fR`)
          .join(", ");
        const badges = [
          ...(item.isDefault ? ["default"] : []),
          ...(item.deprecated ? [formatDeprecationText(item.deprecated)] : []),
        ];
        pushTaggedTerm(lines, names, item.description, badges);
      }
    }
  }

  renderOptionGroupsRoff(lines, doc.optionGroups, "OPTIONS");
  if (doc.globalOptionGroups.length > 0) {
    renderOptionGroupsRoff(
      lines,
      doc.globalOptionGroups,
      doc.optionGroups.length > 0 ? "GLOBAL OPTIONS" : "OPTIONS",
    );
  }

  const envVars = collectEnvVars(doc);
  if (envVars.length > 0) {
    lines.push(".SH ENVIRONMENT");
    for (const entry of envVars) {
      lines.push(
        ".TP",
        `\\fB${escapeRoff(entry.env)}\\fR`,
        entry.description
          ? `${escapeRoffParagraph(entry.description)} (binds to \\fB${escapeRoff(entry.target)}\\fR)`
          : `Fallback value for \\fB${escapeRoff(entry.target)}\\fR.`,
      );
    }
  }

  if (doc.examples.length > 0) {
    lines.push(".SH EXAMPLES");
    for (const example of doc.examples) {
      if (example.description) {
        lines.push(".PP", escapeRoffParagraph(example.description));
      }
      lines.push(
        ".PP",
        ".RS 4",
        ".nf",
        escapeRoffLine(example.command),
        ".fi",
        ".RE",
      );
    }
  }

  if (doc.notes.length > 0) {
    lines.push(".SH NOTES");
    for (const note of doc.notes) {
      lines.push(".PP", escapeRoffParagraph(note));
    }
  }

  const seeAlso: string[] = [];
  if (node.parent && isIncludedNode(node.parent, options)) {
    const parentName = formatManPageName(doc.header.name, node.parent.fullPath);
    seeAlso.push(`\\fB${escapeRoff(parentName)}\\fR(${section})`);
  }
  for (const child of model.tree.listVisibleChildren(node)) {
    if (isIncludedNode(child, options)) {
      const childName = formatManPageName(doc.header.name, child.fullPath);
      seeAlso.push(`\\fB${escapeRoff(childName)}\\fR(${section})`);
    }
  }
  if (options.homepage) {
    seeAlso.push(escapeRoff(options.homepage));
  }
  if (seeAlso.length > 0) {
    lines.push(".SH SEE ALSO", seeAlso.join(", "));
  }

  if (options.authors?.length) {
    lines.push(".SH AUTHORS");
    for (const author of options.authors) {
      lines.push(".PP", escapeRoffParagraph(author));
    }
  }

  return `${lines.join("\n")}\n`;
}

export async function renderManPage(
  source: DocgenSource,
  commandPath: readonly string[] = [],
  options: ManOptions = {},
): Promise<string> {
  const model = resolveModel(source);

  return renderNodeManPage(model, resolveNode(model, commandPath), options);
}

export async function buildManPages(
  source: DocgenSource,
  options: ManOptions = {},
): Promise<readonly GeneratedDocFile[]> {
  const model = resolveModel(source);
  const section = options.section ?? 1;
  const nodes = collectDocNodes(model, options);

  return Promise.all(
    nodes.map(async (node) => ({
      filename: `${formatManPageName(model.meta.name, node.fullPath)}.${section}`,
      commandPath: node.fullPath,
      content: await renderNodeManPage(model, node, options),
    })),
  );
}

export const generateManPages = async (
  source: DocgenSource,
  outDir: string,
  options: ManOptions = {},
): Promise<readonly string[]> =>
  writeDocFiles(await buildManPages(source, options), outDir);
