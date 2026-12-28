import { inspect } from "node:util";

import type { Theme, ThemeToken } from "@clerc/theme";
import stringWidth from "fast-string-width";

import type { LogKind, LogLevel } from "./types";

export const LOG_LABEL_WIDTH = 5;
export const LOG_GUTTER = " ".repeat(LOG_LABEL_WIDTH + 1);

const UNICODE_GLYPHS = {
  bar: "│",
  sep: "›",
  radioActive: "●",
  radioInactive: "○",
  checkSelected: "■",
  checkUnselected: "□",
  ellipsis: "…",
  box: { h: "─", v: "│", tl: "╭", tr: "╮", bl: "╰", br: "╯" },
  spinnerFrames: ["◒", "◐", "◓", "◑"] as readonly string[],
};

const ASCII_GLYPHS: UiGlyphs = {
  bar: "|",
  sep: ">",
  radioActive: "*",
  radioInactive: "o",
  checkSelected: "[x]",
  checkUnselected: "[ ]",
  ellipsis: "...",
  box: { h: "-", v: "|", tl: "+", tr: "+", bl: "+", br: "+" },
  spinnerFrames: ["-", "\\", "|", "/"],
};

export type UiGlyphs = typeof UNICODE_GLYPHS;

export const getGlyphs = (unicode: boolean): UiGlyphs =>
  unicode ? UNICODE_GLYPHS : ASCII_GLYPHS;

export const faint = (theme: Theme, text: string): string =>
  theme.dim(theme.muted(text));

export const KIND_META: Record<
  LogKind,
  {
    readonly level: Exclude<LogLevel, "silent">;
    readonly stderr: boolean;
    readonly token: ThemeToken;
    readonly label: string;
  }
> = {
  step: { level: "info", stderr: false, token: "brand", label: "step" },
  info: { level: "info", stderr: false, token: "info", label: "info" },
  success: { level: "info", stderr: false, token: "success", label: "done" },
  warn: { level: "warn", stderr: true, token: "warn", label: "warn" },
  error: { level: "error", stderr: true, token: "error", label: "error" },
  debug: { level: "debug", stderr: false, token: "muted", label: "debug" },
};

export const formatLogLabel = (
  label: string,
  style?: (text: string) => string,
): string =>
  `${" ".repeat(Math.max(0, LOG_LABEL_WIDTH - label.length))}${style ? style(label) : label}`;

export const wrapText = (text: string, maxWidth: number): string[] =>
  text.split("\n").flatMap((line) => {
    if (maxWidth <= 0 || stringWidth(line) <= maxWidth) {
      return [line];
    }

    const lines: string[] = [];
    let current = "";
    let currentWidth = 0;

    for (const token of line.split(/(\s+)/)) {
      if (token === "") {
        continue;
      }
      const isWhitespace = /^\s+$/.test(token);
      if (currentWidth === 0 && isWhitespace) {
        continue;
      }

      const tokenWidth = stringWidth(token);
      if (currentWidth > 0 && currentWidth + tokenWidth > maxWidth) {
        lines.push(current.trimEnd());
        current = isWhitespace ? "" : token;
        currentWidth = isWhitespace ? 0 : tokenWidth;
      } else {
        current += token;
        currentWidth += tokenWidth;
      }
    }

    if (current.trimEnd().length > 0 || lines.length === 0) {
      lines.push(current.trimEnd());
    }

    return lines;
  });

const errorHeader = (err: Error): string =>
  err.message.length > 0 ? `${err.name}: ${err.message}` : err.name;

function extractStackFrames(err: Error): string[] {
  if (!err.stack) {
    return [];
  }
  const header = errorHeader(err);
  const rawBody = err.stack.startsWith(header)
    ? err.stack.slice(header.length)
    : err.stack;
  const frames = rawBody
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "));
  const appFrames = frames.filter((line) => !line.includes("node:internal/"));

  return appFrames.length > 0 ? appFrames : frames;
}

function formatErrorLines(
  err: Error,
  styleSummary: (text: string) => string,
  styleFrame: (text: string) => string,
  includeHeader: boolean,
  seen = new Set<unknown>(),
): string[] {
  seen.add(err);
  const lines = includeHeader ? [styleSummary(errorHeader(err))] : [];
  for (const frame of extractStackFrames(err)) {
    lines.push(styleFrame(`  ${frame}`));
  }
  if (err.cause !== undefined && !seen.has(err.cause)) {
    if (Error.isError(err.cause)) {
      lines.push(
        styleSummary(`Caused by: ${errorHeader(err.cause)}`),
        ...formatErrorLines(err.cause, styleSummary, styleFrame, false, seen),
      );
    } else {
      lines.push(
        styleSummary(
          `Caused by: ${inspect(err.cause, { colors: false, depth: 2 })}`,
        ),
      );
    }
  }

  return lines;
}

export function formatDetailLines(
  value: unknown,
  theme: Theme,
  color: boolean,
  isDebug: boolean,
): string[] {
  const styleFrame = (text: string) => faint(theme, text);
  const styleSummary = isDebug ? styleFrame : theme.muted;
  if (typeof value === "string") {
    return value.split("\n").map(styleSummary);
  }
  if (Error.isError(value)) {
    return formatErrorLines(value, styleSummary, styleFrame, true);
  }

  return inspect(value, { colors: !isDebug && color, depth: 4 })
    .split("\n")
    .map(styleSummary);
}

export function resolvePayload(
  rawMessage: unknown,
  rawDetails: readonly unknown[],
  theme: Theme,
  color: boolean,
  isDebug: boolean,
): { readonly headline: string; readonly extraLines: readonly string[] } {
  const styleFrame = (text: string) => faint(theme, text);
  const styleSummary = isDebug ? styleFrame : theme.muted;
  const detailLines = rawDetails.flatMap((value) =>
    formatDetailLines(value, theme, color, isDebug),
  );

  if (typeof rawMessage === "string") {
    return { headline: rawMessage, extraLines: detailLines };
  }

  if (Error.isError(rawMessage) && rawDetails.length === 0) {
    return {
      headline: rawMessage.message || rawMessage.name,
      extraLines: formatErrorLines(
        rawMessage,
        styleSummary,
        styleFrame,
        rawMessage.name !== "Error",
      ),
    };
  }

  const [headline = "", ...rest] = inspect(rawMessage, {
    colors: !isDebug && color,
    depth: 4,
  }).split("\n");

  return {
    headline,
    extraLines: [...rest.map(styleSummary), ...detailLines],
  };
}
