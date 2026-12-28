import type { Theme } from "@clerc/theme";
import { wrapText } from "@clerc/ui";

import type { CommandNode } from "../command-tree";
import type { CliModel, MetaAsyncGetter } from "../types";
import { resolveAsyncValue } from "../utils";
import type {
  HelpArgumentItem,
  HelpCommandItem,
  HelpDocument,
  HelpExampleItem,
  HelpOptionGroup,
  HelpOptionItem,
} from "./document";
import {
  buildHelpDocument,
  formatDeprecationText,
  formatFullCommandName,
} from "./document";
import type { TwoColumnRow } from "./layout";
import {
  MAX_READABLE_WIDTH,
  formatTwoColumn,
  measureColumnWidth,
} from "./layout";

export interface HelpRenderContext {
  readonly theme: Theme;
  readonly columns: number;
  readonly unicode: boolean;
  readonly hasAnyShort: boolean;
  readonly formatCommands: (rows: readonly TwoColumnRow[]) => string[];
  readonly formatOptions: (rows: readonly TwoColumnRow[]) => string[];
  readonly section: (
    heading: string,
    lines: readonly string[],
    tags?: readonly string[],
  ) => string | undefined;
}

type HelpSectionName =
  | "header"
  | "usage"
  | "arguments"
  | "commands"
  | "options"
  | "globalOptions"
  | "examples"
  | "notes";

type HelpSectionRenderer = (
  doc: HelpDocument,
  ctx: HelpRenderContext,
) => string | undefined;

export type HelpSectionRenderers = Readonly<
  Record<HelpSectionName, HelpSectionRenderer>
>;

interface BaseRenderHelpOptions {
  readonly theme: Theme;
  readonly columns?: number;
  readonly unicode?: boolean;
  readonly sections?: Partial<HelpSectionRenderers>;
}

export interface RenderHelpDocumentOptions extends BaseRenderHelpOptions {
  readonly header?: string;
  readonly footer?: string;
}

export interface RenderHelpOptions extends BaseRenderHelpOptions {
  readonly node?: CommandNode;
  readonly header?: MetaAsyncGetter<string | undefined | void>;
  readonly footer?: MetaAsyncGetter<string | undefined | void>;
}

interface FormattedRowGroup {
  readonly title: string;
  readonly tags?: readonly string[];
  readonly rows: readonly TwoColumnRow[];
}

const SNAP_MAX_COL_WIDTH = 18;
const SNAP_MAX_DIFF = 6;

function formatDeprecatedTag(
  deprecated: boolean | string | undefined,
  theme: Theme,
): string | undefined {
  const text = formatDeprecationText(deprecated);

  return text ? theme.warn(`[${text}]`) : undefined;
}

const formatArgumentRow = (
  arg: HelpArgumentItem,
  theme: Theme,
): TwoColumnRow => [
  theme.command(arg.token),
  {
    text: arg.description,
    tags: [
      ...(arg.typeLabel ? [theme.placeholder(`[${arg.typeLabel}]`)] : []),
      ...(arg.defaultText === undefined
        ? []
        : [theme.muted(`[default: ${arg.defaultText}]`)]),
      ...(arg.env ? [theme.muted(`[env: ${arg.env}]`)] : []),
    ],
  },
];

function formatCommandRow(cmd: HelpCommandItem, theme: Theme): TwoColumnRow {
  const aliasPart =
    cmd.aliases.length > 0
      ? ` ${theme.muted(`(${cmd.aliases.join(", ")})`)}`
      : "";
  const depTag = formatDeprecatedTag(cmd.deprecated, theme);

  return [
    `${theme.command(cmd.name)}${aliasPart}`,
    {
      text: cmd.description,
      tags: [
        ...(cmd.isDefault ? [theme.muted("[default]")] : []),
        ...(depTag ? [depTag] : []),
      ],
    },
  ];
}

function formatOptionRow(
  opt: HelpOptionItem,
  theme: Theme,
  hasAnyShort: boolean,
): TwoColumnRow {
  const names = [
    ...(opt.short ? [`-${opt.short}`] : []),
    opt.longName,
    ...opt.aliases,
    ...(opt.negatedName ? [opt.negatedName] : []),
  ].map(theme.flag);
  const indent = !opt.short && hasAnyShort ? "    " : "";
  const placeholderPart = opt.placeholder
    ? opt.optionalValue
      ? theme.placeholder(`[=${opt.placeholder}]`)
      : ` ${theme.placeholder(opt.placeholder)}`
    : "";
  const depTag = formatDeprecatedTag(opt.deprecated, theme);

  return [
    `${indent}${names.join(theme.muted(", "))}${placeholderPart}`,
    {
      text: opt.description,
      tags: [
        ...(opt.required ? [theme.muted("[required]")] : []),
        ...(opt.defaultText === undefined
          ? []
          : [theme.muted(`[default: ${opt.defaultText}]`)]),
        ...(opt.env ? [theme.muted(`[env: ${opt.env}]`)] : []),
        ...(depTag ? [depTag] : []),
        ...(opt.constraints ?? []).map((c) => theme.muted(`[${c}]`)),
      ],
    },
  ];
}

const renderGroupedRows = (
  groups: readonly FormattedRowGroup[],
  formatRows: (rows: readonly TwoColumnRow[]) => string[],
  ctx: HelpRenderContext,
): string | undefined =>
  groups
    .map((group) =>
      ctx.section(group.title, formatRows(group.rows), group.tags),
    )
    .filter((block): block is string => Boolean(block))
    .join("\n\n") || undefined;

const mapOptionGroups = (
  groups: readonly HelpOptionGroup[],
  theme: Theme,
  hasAnyShort: boolean,
): FormattedRowGroup[] =>
  groups.map((group) => ({
    title: group.title,
    tags: group.tags,
    rows: group.items.map((opt) => formatOptionRow(opt, theme, hasAnyShort)),
  }));

function formatExampleCommand(cmd: string, theme: Theme): string {
  const leadMatch = /^\$\s+/.exec(cmd);

  return leadMatch
    ? `${theme.muted(leadMatch[0])}${cmd.slice(leadMatch[0].length)}`
    : cmd;
}

function renderExampleLines(
  examples: readonly HelpExampleItem[],
  theme: Theme,
): string[] {
  const lines: string[] = [];
  for (const [i, example] of examples.entries()) {
    if (i > 0) {
      lines.push("");
    }
    if (example.description) {
      for (const descLine of example.description.split("\n")) {
        lines.push(`  ${theme.muted(`# ${descLine}`)}`);
      }
    }
    for (const cmdLine of example.command.split("\n")) {
      lines.push(`  ${formatExampleCommand(cmdLine, theme)}`);
    }
  }

  return lines;
}

export const defaultHelpSections: HelpSectionRenderers = {
  header(doc, { theme, columns }) {
    const { name, commandPath, version, description, aliases } = doc.header;
    const titleParts = [
      theme.brand(formatFullCommandName(name, commandPath)),
      version ? theme.muted(version) : undefined,
    ].filter(Boolean);
    const aliasPart =
      aliases.length > 0
        ? theme.muted(
            `${aliases.length > 1 ? "aliases" : "alias"}: ${aliases.join(", ")}`,
          )
        : undefined;
    const firstLine = aliasPart
      ? `${titleParts.join(" ")}  ${aliasPart}`
      : titleParts.join(" ");

    return description
      ? [
          firstLine,
          ...wrapText(description, Math.min(columns, MAX_READABLE_WIDTH)),
        ].join("\n")
      : firstLine;
  },

  usage(doc, ctx) {
    const { theme } = ctx;
    const { command, subcommand, hasOptions, args } = doc.usage;
    const parts = [
      theme.command(command),
      subcommand === "required"
        ? theme.placeholder("<command>")
        : subcommand === "optional"
          ? theme.muted("[command]")
          : "",
      hasOptions ? theme.muted("[options]") : "",
      ...args.map((arg) =>
        arg.kind === "double-dash" || arg.optional
          ? theme.muted(arg.text)
          : theme.placeholder(arg.text),
      ),
    ].filter(Boolean);

    return ctx.section("Usage", [`  ${parts.join(" ")}`]);
  },

  arguments: (doc, ctx) =>
    ctx.section(
      "Arguments",
      ctx.formatOptions(
        doc.arguments.map((arg) => formatArgumentRow(arg, ctx.theme)),
      ),
    ),

  commands: (doc, ctx) =>
    renderGroupedRows(
      doc.commandGroups.map((group) => ({
        title: group.title,
        rows: group.items.map((cmd) => formatCommandRow(cmd, ctx.theme)),
      })),
      ctx.formatCommands,
      ctx,
    ),

  options: (doc, ctx) =>
    renderGroupedRows(
      mapOptionGroups(doc.optionGroups, ctx.theme, ctx.hasAnyShort),
      ctx.formatOptions,
      ctx,
    ),

  globalOptions: (doc, ctx) =>
    renderGroupedRows(
      mapOptionGroups(doc.globalOptionGroups, ctx.theme, ctx.hasAnyShort),
      ctx.formatOptions,
      ctx,
    ),

  examples: (doc, ctx) =>
    ctx.section("Examples", renderExampleLines(doc.examples, ctx.theme)),

  notes(doc, ctx) {
    const noteWidth = Math.max(
      20,
      Math.min(ctx.columns, MAX_READABLE_WIDTH) - 2,
    );

    return ctx.section(
      "Notes",
      doc.notes.flatMap((note) =>
        wrapText(note, noteWidth).map((line) => `  ${line}`),
      ),
    );
  },
};

function resolveAlignedWidths(
  commandRows: readonly TwoColumnRow[],
  optionRows: readonly TwoColumnRow[],
  columns: number,
) {
  const commandColWidth = measureColumnWidth(commandRows, {
    maxWidth: columns,
  });
  const optionColWidth = measureColumnWidth(optionRows, { maxWidth: columns });

  if (commandRows.length > 0 && optionRows.length > 0) {
    const maxW = Math.max(commandColWidth, optionColWidth);
    if (
      maxW <= SNAP_MAX_COL_WIDTH &&
      Math.abs(commandColWidth - optionColWidth) <= SNAP_MAX_DIFF
    ) {
      return { commandColWidth: maxW, optionColWidth: maxW };
    }
  }

  return { commandColWidth, optionColWidth };
}

export function renderHelpDocument(
  doc: HelpDocument,
  options: RenderHelpDocumentOptions,
): string {
  const { theme, columns = 80, unicode = true, sections: overrides } = options;
  const hasAnyShort =
    doc.optionGroups.some((g) => g.items.some((o) => Boolean(o.short))) ||
    doc.globalOptionGroups.some((g) => g.items.some((o) => Boolean(o.short)));

  const argumentRows = doc.arguments.map((arg) =>
    formatArgumentRow(arg, theme),
  );
  const commandGroups: FormattedRowGroup[] = doc.commandGroups.map((group) => ({
    title: group.title,
    rows: group.items.map((cmd) => formatCommandRow(cmd, theme)),
  }));
  const optionGroups = mapOptionGroups(doc.optionGroups, theme, hasAnyShort);
  const globalOptionGroups = mapOptionGroups(
    doc.globalOptionGroups,
    theme,
    hasAnyShort,
  );

  const { commandColWidth, optionColWidth } = resolveAlignedWidths(
    commandGroups.flatMap((g) => g.rows),
    [
      ...argumentRows,
      ...optionGroups.flatMap((g) => g.rows),
      ...globalOptionGroups.flatMap((g) => g.rows),
    ],
    columns,
  );
  const gap = columns >= 90 ? 4 : 3;

  const ctx: HelpRenderContext = {
    theme,
    columns,
    unicode,
    hasAnyShort,
    formatCommands: (rows) =>
      formatTwoColumn(rows, {
        indent: 2,
        gap,
        maxWidth: columns,
        colWidth: commandColWidth,
      }),
    formatOptions: (rows) =>
      formatTwoColumn(rows, {
        indent: 2,
        gap,
        maxWidth: columns,
        colWidth: optionColWidth,
      }),
    section: (heading, lines, tags) => {
      if (lines.length === 0) {
        return undefined;
      }
      const badge = tags?.length
        ? `  ${tags.map((t) => theme.muted(`[${t}]`)).join(" ")}`
        : "";

      return `${theme.heading(heading.toUpperCase())}${badge}\n${lines.join("\n")}`;
    },
  };

  return [
    options.header,
    (overrides?.header ?? defaultHelpSections.header)(doc, ctx),
    (overrides?.usage ?? defaultHelpSections.usage)(doc, ctx),
    overrides?.arguments
      ? overrides.arguments(doc, ctx)
      : ctx.section("Arguments", ctx.formatOptions(argumentRows)),
    overrides?.commands
      ? overrides.commands(doc, ctx)
      : renderGroupedRows(commandGroups, ctx.formatCommands, ctx),
    overrides?.options
      ? overrides.options(doc, ctx)
      : renderGroupedRows(optionGroups, ctx.formatOptions, ctx),
    overrides?.globalOptions
      ? overrides.globalOptions(doc, ctx)
      : renderGroupedRows(globalOptionGroups, ctx.formatOptions, ctx),
    (overrides?.examples ?? defaultHelpSections.examples)(doc, ctx),
    (overrides?.notes ?? defaultHelpSections.notes)(doc, ctx),
    options.footer,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function renderHelp(
  model: CliModel,
  options: RenderHelpOptions,
): Promise<string> {
  const doc = await buildHelpDocument(model, options.node);
  const header = options.header
    ? await resolveAsyncValue(options.header, model.meta)
    : undefined;
  const footer = options.footer
    ? await resolveAsyncValue(options.footer, model.meta)
    : undefined;

  return renderHelpDocument(doc, {
    theme: options.theme,
    columns: options.columns,
    unicode: options.unicode,
    header: header ?? undefined,
    footer: footer ?? undefined,
    sections: options.sections,
  });
}
