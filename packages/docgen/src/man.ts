import type { HelpDocument, HelpOptionGroup } from "clerc";
import { formatDeprecationText } from "clerc/tooling";

import type {
  DocIndex,
  DocPage,
  DocgenOptions,
  DocgenSource,
  GeneratedDocFile,
} from "./shared";
import {
  buildDocPages,
  formatArgumentMeta,
  formatCommandBadges,
  formatOptionMeta,
  formatOptionSpec,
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
  const body = [
    ...(description ? [roffBlock(description)] : []),
    ...(meta.length > 0 ? [roffBlock(`[${meta.join("; ")}]`)] : []),
  ];
  lines.push(".TP", term, body.length > 0 ? body.join("\n") : "\\&");
}

function pushOptionGroupsRoff(
  lines: string[],
  groups: readonly HelpOptionGroup[],
  sectionTitle: string,
  useSubheadings: boolean,
): void {
  if (groups.length === 0) {
    return;
  }

  lines.push(`.SH ${sectionTitle}`);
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

function collectEnvVars(doc: HelpDocument) {
  const seen = new Set<string>();
  const entries: { env: string; target: string; description?: string }[] = [];
  function add(env: string | undefined, target: string, description?: string) {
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

function renderPageMan(
  index: DocIndex,
  page: DocPage,
  options: ManOptions,
): string {
  const { node, doc, manPageName } = page;
  const section = options.section ?? 1;
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const sourceLabel =
    options.source ??
    [doc.header.name, doc.header.version].filter(Boolean).join(" ");
  const summary = doc.header.description?.replace(/\s+/g, " ").trim() ?? "";

  const lines: string[] = [
    `.TH ${roffMacroArg(manPageName.toUpperCase())} ${roffMacroArg(String(section))} ${roffMacroArg(date)} ${roffMacroArg(sourceLabel)} ${roffMacroArg(options.manual ?? "User Commands")}`,
    ".SH NAME",
    summary
      ? `${roffLine(manPageName)} \\- ${roffText(summary)}`
      : roffLine(manPageName),
    ".SH SYNOPSIS",
    formatRoffUsage(doc),
  ];

  const cmdDeprecation = formatDeprecationText(node.command?.deprecated);
  const descParts = [
    ...(doc.header.description ? [roffBlock(doc.header.description)] : []),
    ...(doc.header.aliases.length > 0
      ? [
          `Aliases: ${doc.header.aliases.map((a) => `\\fB${roffInline(a)}\\fR`).join(", ")}`,
        ]
      : []),
    ...(cmdDeprecation ? [`\\fBNote:\\fR ${roffBlock(cmdDeprecation)}.`] : []),
  ];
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
    for (const group of doc.commandGroups) {
      if (doc.hasCustomCommandGroups) {
        lines.push(`.SS ${roffMacroArg(group.title)}`);
      }
      for (const item of group.items) {
        const names = [item.name, ...item.aliases]
          .map((n) => `\\fB${roffInline(n)}\\fR`)
          .join(", ");
        pushTaggedTerm(
          lines,
          names,
          item.description,
          formatCommandBadges(item),
        );
      }
    }
  }

  pushOptionGroupsRoff(
    lines,
    doc.optionGroups,
    "OPTIONS",
    doc.hasCustomOptionGroups,
  );
  pushOptionGroupsRoff(
    lines,
    doc.globalOptionGroups,
    doc.optionGroups.length > 0 ? "GLOBAL OPTIONS" : "OPTIONS",
    doc.hasCustomGlobalOptionGroups,
  );

  const envVars = collectEnvVars(doc);
  if (envVars.length > 0) {
    lines.push(".SH ENVIRONMENT");
    for (const { env, target, description } of envVars) {
      lines.push(
        ".TP",
        `\\fB${roffInline(env)}\\fR`,
        description
          ? `${roffBlock(description)} (binds to \\fB${roffInline(target)}\\fR)`
          : `Fallback value for \\fB${roffInline(target)}\\fR.`,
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

  const seeAlso = [
    ...(node.parent ? [node.parent] : []),
    ...index.model.tree.listVisibleChildren(node),
  ]
    .map((rel) => index.byKey.get(pathKey(rel.fullPath)))
    .filter((target): target is NonNullable<typeof target> => Boolean(target))
    .map((target) => `\\fB${roffInline(target.manPageName)}\\fR(${section})`);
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
  const { index, page } = await resolveDocPage(source, commandPath, options);

  return renderPageMan(index, page, options);
}

export async function buildManPages(
  source: DocgenSource,
  options: ManOptions = {},
): Promise<readonly GeneratedDocFile[]> {
  const { index, pages } = await buildDocPages(source, options);
  const section = options.section ?? 1;

  return pages.map((page) => ({
    filename: `${page.manPageName}.${section}`,
    commandPath: page.node.fullPath,
    content: renderPageMan(index, page, options),
  }));
}

export const generateManPages = async (
  source: DocgenSource,
  outDir: string,
  options: ManOptions = {},
): Promise<readonly string[]> =>
  writeDocFiles(await buildManPages(source, options), outDir);
