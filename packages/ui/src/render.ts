import type { Readable, Writable } from "node:stream";

import type { State } from "@clack/core";
import { detectColor, detectUnicode } from "@clerc/terminal";
import type { Theme } from "@clerc/theme";
import { createTheme } from "@clerc/theme";

import { LOG_GUTTER, formatLabel } from "./format";

export interface PromptCommonOptions {
  readonly input?: Readable;
  readonly output?: Writable;
  readonly signal?: AbortSignal;
  readonly accessible?: boolean;
  readonly theme?: Theme;
  readonly color?: boolean;
  readonly unicode?: boolean;
}

export interface RenderStyle {
  readonly theme: Theme;
  readonly unicode: boolean;
  readonly bar: string;
  readonly sep: string;
  readonly radioActive: string;
  readonly radioInactive: string;
  readonly checkSelected: string;
  readonly checkUnselected: string;
  readonly pointer: string;
  readonly ellipsis: string;
  readonly faint: (text: string) => string;
  readonly rail: string;
  readonly errorRail: string;
}

export function assertInteractiveTty(opts?: PromptCommonOptions): void {
  if (
    (!opts?.input && !process.stdin.isTTY) ||
    (!opts?.output && !process.stdout.isTTY)
  ) {
    throw new Error(
      "Interactive prompts require a TTY terminal. Pass explicit flags or provide custom input/output streams.",
    );
  }
}

export function resolveRenderStyle(opts?: PromptCommonOptions): RenderStyle {
  const color = opts?.color ?? detectColor();
  const unicode = opts?.unicode ?? detectUnicode();
  const theme = opts?.theme ?? createTheme(color);
  const faint = (text: string): string => theme.dim(theme.muted(text));
  const bar = unicode ? "│" : "|";

  return {
    theme,
    unicode,
    bar,
    sep: unicode ? "›" : ">",
    radioActive: unicode ? "●" : "*",
    radioInactive: unicode ? "○" : "o",
    checkSelected: unicode ? "■" : "[x]",
    checkUnselected: unicode ? "□" : "[ ]",
    pointer: unicode ? "›" : ">",
    ellipsis: unicode ? "…" : "...",
    faint,
    rail: `${LOG_GUTTER}${faint(bar)} `,
    errorRail: `${LOG_GUTTER}${theme.error(bar)} `,
  };
}

export function formatPromptLabel(state: State, theme: Theme): string {
  switch (state) {
    case "submit": {
      return formatLabel("done", theme, "success", true);
    }
    case "cancel": {
      return formatLabel("warn", theme, "warn", true);
    }
    case "error": {
      return formatLabel("error", theme, "error", true);
    }
    case "validating": {
      return formatLabel("wait", theme, "muted", true);
    }
    default: {
      return theme.enabled
        ? `\x1B[7m${theme.bold(" ask ")}\x1B[27m`
        : formatLabel("ask", theme, "brand", true);
    }
  }
}

export function renderPlaceholderWithCursor(
  placeholder: string,
  theme: Theme,
): string {
  if (!placeholder) {
    return "";
  }
  if (!theme.enabled) {
    return placeholder;
  }
  const [first, ...rest] = placeholder;

  return `\x1B[7m${first}\x1B[27m${theme.dim(rest.join(""))}`;
}

export function renderCollapsed(
  state: "submit" | "cancel",
  message: string,
  summary: string,
  style: RenderStyle,
): string {
  const { theme, sep, faint } = style;
  const label = formatPromptLabel(state, theme);
  const title = state === "cancel" ? theme.muted(message) : message;
  const value =
    summary.length > 0 ? ` ${faint(sep)} ${theme.muted(summary)}` : "";

  return `${label} ${title}${value}`;
}

export function renderActiveFrame(params: {
  readonly state: State;
  readonly message: string;
  readonly bodyLines: readonly string[];
  readonly error?: string;
  readonly footer?: string;
  readonly style: RenderStyle;
}): string {
  const { state, message, bodyLines, error, footer, style } = params;
  const { theme, rail, errorRail, faint } = style;
  const label = formatPromptLabel(state, theme);
  const prefix = state === "error" ? errorRail : rail;
  const lines = [
    `${label} ${theme.bold(message)}`,
    ...bodyLines.map((line) => `${prefix}${line}`),
  ];

  if (state === "validating") {
    lines.push(`${rail}${faint("Validating...")}`);
  } else if (state === "error" && error) {
    lines.push(`${errorRail}${theme.error(error)}`);
  } else if (footer) {
    lines.push(`${rail}${faint(footer)}`);
  }

  return lines.join("\n");
}

export function renderOptionWindow<T>(params: {
  readonly items: readonly T[];
  readonly cursor: number;
  readonly maxItems?: number;
  readonly style: RenderStyle;
  readonly renderItem: (item: T, index: number) => string;
}): string[] {
  const { items, cursor, style, renderItem } = params;
  const maxItems = Math.max(1, params.maxItems ?? 8);

  if (items.length <= maxItems) {
    return items.map((item, i) => renderItem(item, i));
  }

  const half = Math.floor(maxItems / 2);
  let start = Math.max(0, cursor - half);
  if (start + maxItems > items.length) {
    start = Math.max(0, items.length - maxItems);
  }
  const end = Math.min(items.length, start + maxItems);
  const lines: string[] = [];

  if (start > 0) {
    lines.push(style.faint(style.ellipsis));
  }
  for (let i = start; i < end; i++) {
    lines.push(renderItem(items[i], i));
  }
  if (end < items.length) {
    lines.push(style.faint(style.ellipsis));
  }

  return lines;
}
