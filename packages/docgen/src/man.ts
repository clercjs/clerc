import type { HelpArgumentItem, HelpDocument, HelpOptionGroup } from "clerc";

import type {
  DocPage,
  DocTree,
  DocgenOptions,
  DocgenSource,
  GeneratedDocFile,
} from "./shared";
import {
  buildDocTree,
  formatDeprecationText,
  formatOptionMeta,
  formatOptionSpec,
  hasCustomGroupHeadings,
  pathKey,
  resolveDocPage,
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

const roffText = (text: string): string =>
  text.replace(/\\/g, "\\(rs").replace(/-/g, "\\-");

const roffInline = (text: string): string =>
  roffText(text.replace(/[\r\n]+/g, " "));

function roffLine(text: string): string {
  const escaped = roffText(text);

  return escaped.startsWith(".") || escaped.startsWith("'")
    ? `\\&${escaped}`
    : escaped;
}

const roffBlock = (text: string): string =>
  text.split(/\r?\n/).map(roffLine).join("\n");

const roffMacroArg = (text: string): string =>
  `"${roffInline(text).trim().replace(/"/g, '""')}"`;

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

function collectEnvVars(doc: HelpDocument) {
  const seen = new Set<string>();
  const entries: { env: string; target: string; description?: string }[] = [];
  function add(
    env: string | undefined,
    target: string,
    description?: string,
  ): void {
    if (env && !seen.has(env)) {
      seen.add(env);
      entries.push({ env, target, description });
    }
  }

  for (const arg of doc.arguments) {
    add(arg.env, arg.token, arg.description);
  }
  for (const group of [...doc.optionGroups, ...doc.globalOptionGroups]) {
    for (const opt of group.items) {
      add(opt.env, opt.longName, opt.description);
    }
  }

  return entries;
}

function formatRoffUsage(doc: HelpDocument): string {
  const parts = [`\\fB${roffInline(doc.usage.command)}\\fR`];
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
        ? roffInline(arg.text)
        : `\\fI${roffInline(arg.text)}\\fR`,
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
    body.push(roffBlock(description));
  }
  if (meta.length > 0) {
    body.push(roffBlock(`[${meta.join("; ")}]`));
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
      lines.push(`.SS ${roffMacroArg(`${group.title}${suffix}`)}`);
    }
    for (const opt of group.items) {
      pushTaggedTerm(
        lines,
        `\\fB${roffInline(formatOptionSpec(opt))}\\fR`,
        opt.description,
        formatOptionMeta(opt),
      );
    }
  }
}

function renderPageMan(
  tree: DocTree,
  page: DocPage,
  options: ManOptions,
): string {
  const { node, doc, manPageName } = page;
  const section = options.section ?? 1;
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const sourceLabel =
    options.source ??
    [doc.header.name, doc.header.version].filter(Boolean).join(" ");
  const manual = options.manual ?? "User Commands";
  const summary = doc.header.description
    ? doc.header.description.replace(/\s+/g, " ").trim()
    : "";

  const lines: string[] = [
    `.TH ${roffMacroArg(manPageName.toUpperCase())} ${roffMacroArg(String(section))} ${roffMacroArg(date)} ${roffMacroArg(sourceLabel)} ${roffMacroArg(manual)}`,
    ".SH NAME",
    summary
      ? `${roffLine(manPageName)} \\- ${roffText(summary)}`
      : roffLine(manPageName),
    ".SH SYNOPSIS",
    formatRoffUsage(doc),
  ];

  const descParts: string[] = [];
  if (doc.header.description) {
    descParts.push(roffBlock(doc.header.description));
  }
  if (doc.header.aliases.length > 0) {
    descParts.push(
      `Aliases: ${doc.header.aliases.map((a) => `\\fB${roffInline(a)}\\fR`).join(", ")}`,
    );
  }
  const cmdDeprecation = formatDeprecationText(node.command?.deprecated);
  if (cmdDeprecation) {
    descParts.push(`\\fBNote:\\fR ${roffBlock(cmdDeprecation)}.`);
  }
  if (descParts.length > 0) {
    lines.push(".SH DESCRIPTION", descParts.join("\n.PP\n"));
  }

  if (doc.arguments.length > 0) {
    lines.push(".SH ARGUMENTS");
    for (const arg of doc.arguments) {
      pushTaggedTerm(
        lines,
        `\\fI${roffInline(arg.token)}\\fR`,
        arg.description,
        formatArgumentMeta(arg),
      );
    }
  }

  if (doc.commandGroups.length > 0) {
    lines.push(
      `.SH ${node.fullPath.length === 0 ? "COMMANDS" : "SUBCOMMANDS"}`,
    );
    const useSubheadings = hasCustomGroupHeadings(doc.commandGroups, [
      "Commands",
      "Subcommands",
    ]);

    for (const group of doc.commandGroups) {
      if (useSubheadings) {
        lines.push(`.SS ${roffMacroArg(group.title)}`);
      }
      for (const item of group.items) {
        const names = [item.name, ...item.aliases]
          .map((n) => `\\fB${roffInline(n)}\\fR`)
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
    for (const envEntry of envVars) {
      lines.push(
        ".TP",
        `\\fB${roffInline(envEntry.env)}\\fR`,
        envEntry.description
          ? `${roffBlock(envEntry.description)} (binds to \\fB${roffInline(envEntry.target)}\\fR)`
          : `Fallback value for \\fB${roffInline(envEntry.target)}\\fR.`,
      );
    }
  }

  if (doc.examples.length > 0) {
    lines.push(".SH EXAMPLES");
    for (const example of doc.examples) {
      if (example.description) {
        lines.push(".PP", roffBlock(example.description));
      }
      lines.push(
        ".PP",
        ".RS 4",
        ".nf",
        roffBlock(example.command),
        ".fi",
        ".RE",
      );
    }
  }

  if (doc.notes.length > 0) {
    lines.push(".SH NOTES");
    for (const note of doc.notes) {
      lines.push(".PP", roffBlock(note));
    }
  }

  const seeAlso: string[] = [];
  const related = [
    ...(node.parent ? [node.parent] : []),
    ...tree.model.tree.listVisibleChildren(node),
  ];
  for (const rel of related) {
    const target = tree.byKey.get(pathKey(rel.fullPath));
    if (target) {
      seeAlso.push(`\\fB${roffInline(target.manPageName)}\\fR(${section})`);
    }
  }
  if (options.homepage) {
    seeAlso.push(roffLine(options.homepage.replace(/[\r\n]+/g, " ").trim()));
  }
  if (seeAlso.length > 0) {
    lines.push(".SH SEE ALSO", seeAlso.join(", "));
  }

  if (options.authors?.length) {
    lines.push(".SH AUTHORS");
    for (const author of options.authors) {
      lines.push(".PP", roffBlock(author));
    }
  }

  return `${lines.join("\n")}\n`;
}

export async function renderManPage(
  source: DocgenSource,
  commandPath: readonly string[] = [],
  options: ManOptions = {},
): Promise<string> {
  const { tree, page } = await resolveDocPage(source, commandPath, options);

  return renderPageMan(tree, page, options);
}

export async function buildManPages(
  source: DocgenSource,
  options: ManOptions = {},
): Promise<readonly GeneratedDocFile[]> {
  const tree = await buildDocTree(source, options);
  const section = options.section ?? 1;

  return tree.pages.map((page) => ({
    filename: `${page.manPageName}.${section}`,
    commandPath: page.node.fullPath,
    content: renderPageMan(tree, page, options),
  }));
}

export const generateManPages = async (
  source: DocgenSource,
  outDir: string,
  options: ManOptions = {},
): Promise<readonly string[]> =>
  writeDocFiles(await buildManPages(source, options), outDir);
