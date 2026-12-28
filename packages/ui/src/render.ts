import type { Readable, Writable } from "node:stream";
import { styleText } from "node:util";

import type { State } from "@clack/core";
import { detectColor, detectUnicode } from "@clerc/terminal";
import type { Theme, ThemeToken } from "@clerc/theme";
import { createTheme } from "@clerc/theme";

import type { UiGlyphs } from "./format";
import { LOG_GUTTER, faint, formatLogLabel, getGlyphs } from "./format";

export interface PromptCommonOptions {
  readonly input?: Readable;
  readonly output?: Writable;
  readonly signal?: AbortSignal;
  readonly accessible?: boolean;
  readonly theme?: Theme;
  readonly color?: boolean;
  readonly unicode?: boolean;
}

export interface PromptOption<Value = unknown> {
  readonly value: Value;
  readonly label?: string;
  readonly hint?: string;
  readonly disabled?: boolean;
}

export interface RenderStyle {
  readonly theme: Theme;
  readonly unicode: boolean;
  readonly glyphs: UiGlyphs;
}

const PROMPT_STATE_LABELS: Partial<
  Record<State, readonly [label: string, token: ThemeToken]>
> = {
  submit: ["done", "success"],
  cancel: ["warn", "warn"],
  error: ["error", "error"],
  validating: ["wait", "muted"],
};

const inverse = (text: string): string =>
  styleText("inverse", text, { validateStream: false });

export const optionLabel = (opt: PromptOption): string =>
  opt.label ?? String(opt.value);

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

  return {
    theme: opts?.theme ?? createTheme(color),
    unicode,
    glyphs: getGlyphs(unicode),
  };
}

function formatPromptLabel(state: State, theme: Theme): string {
  const entry = PROMPT_STATE_LABELS[state];
  if (entry) {
    return formatLogLabel(entry[0], (t) => theme.bold(theme[entry[1]](t)));
  }

  return theme.enabled
    ? inverse(theme.bold(" ask "))
    : formatLogLabel("ask", (t) => theme.bold(theme.brand(t)));
}

export function renderInputLine(
  input: {
    readonly state: State;
    readonly userInput: string;
    readonly userInputWithCursor: string;
  },
  { theme, glyphs }: RenderStyle,
  placeholder?: string,
): string {
  const cue =
    input.state === "error" ? theme.error(glyphs.sep) : theme.bold(glyphs.sep);
  if (!input.userInput && placeholder) {
    if (!theme.enabled) {
      return `${cue} ${placeholder}`;
    }
    const [first, ...rest] = placeholder;

    return `${cue} ${inverse(first)}${theme.dim(rest.join(""))}`;
  }

  return `${cue} ${input.userInputWithCursor}`;
}

export function renderRadioOption(
  opt: PromptOption,
  active: boolean,
  { theme, glyphs }: RenderStyle,
): string {
  const label = optionLabel(opt);
  if (opt.disabled) {
    return `${faint(theme, glyphs.radioInactive)} ${faint(theme, label)}${opt.hint ? `  ${faint(theme, opt.hint)}` : ""}`;
  }
  if (active) {
    return `${theme.bold(glyphs.radioActive)} ${theme.bold(label)}${opt.hint ? `  ${theme.muted(opt.hint)}` : ""}`;
  }

  return `${faint(theme, glyphs.radioInactive)} ${theme.muted(label)}`;
}

export function renderCheckOption(
  opt: PromptOption,
  active: boolean,
  selected: boolean,
  { theme, glyphs }: RenderStyle,
): string {
  const label = optionLabel(opt);
  if (opt.disabled) {
    return `${faint(theme, glyphs.checkUnselected)} ${faint(theme, label)}${opt.hint ? `  ${faint(theme, opt.hint)}` : ""}`;
  }
  const icon = selected
    ? theme.success(glyphs.checkSelected)
    : active
      ? theme.bold(glyphs.checkUnselected)
      : faint(theme, glyphs.checkUnselected);
  const textLabel = active
    ? theme.bold(label)
    : selected
      ? label
      : theme.muted(label);
  const hint = active && opt.hint ? `  ${theme.muted(opt.hint)}` : "";

  return `${icon} ${textLabel}${hint}`;
}

export function renderPromptFrame(
  instance: { readonly state: State; readonly error?: string },
  message: string,
  style: RenderStyle,
  submitSummary: () => string,
  bodyLines: () => readonly string[],
  footer?: string,
): string {
  const { theme, glyphs } = style;
  const label = formatPromptLabel(instance.state, theme);

  if (instance.state === "submit" || instance.state === "cancel") {
    const isCancel = instance.state === "cancel";
    const summary = isCancel ? "cancelled" : submitSummary();
    const title = isCancel ? theme.muted(message) : message;
    const value = summary
      ? ` ${faint(theme, glyphs.sep)} ${theme.muted(summary)}`
      : "";

    return `${label} ${title}${value}`;
  }

  const rail = `${LOG_GUTTER}${faint(theme, glyphs.bar)} `;
  const errorRail = `${LOG_GUTTER}${theme.error(glyphs.bar)} `;
  const prefix = instance.state === "error" ? errorRail : rail;
  const lines = [
    `${label} ${theme.bold(message)}`,
    ...bodyLines().map((line) => `${prefix}${line}`),
  ];

  if (instance.state === "validating") {
    lines.push(`${rail}${faint(theme, "Validating...")}`);
  } else if (instance.state === "error" && instance.error) {
    lines.push(`${errorRail}${theme.error(instance.error)}`);
  } else if (footer) {
    lines.push(`${rail}${faint(theme, footer)}`);
  }

  return lines.join("\n");
}

export function renderOptionWindow<T>(
  items: readonly T[],
  cursor: number,
  maxItemsOpt: number | undefined,
  { theme, glyphs }: RenderStyle,
  renderItem: (item: T, index: number) => string,
): string[] {
  const maxItems = Math.max(1, maxItemsOpt ?? 8);
  if (items.length <= maxItems) {
    return items.map(renderItem);
  }

  const start = Math.max(
    0,
    Math.min(cursor - Math.floor(maxItems / 2), items.length - maxItems),
  );
  const end = Math.min(items.length, start + maxItems);
  const lines: string[] = [];

  if (start > 0) {
    lines.push(faint(theme, glyphs.ellipsis));
  }
  for (let i = start; i < end; i++) {
    lines.push(renderItem(items[i], i));
  }
  if (end < items.length) {
    lines.push(faint(theme, glyphs.ellipsis));
  }

  return lines;
}
