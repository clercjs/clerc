import type { TerminalStream } from "@clerc/terminal";
import { createTerminal } from "@clerc/terminal";
import type { Theme } from "@clerc/theme";
import { createTheme } from "@clerc/theme";

import type { UiGlyphs } from "./format";
import {
  KIND_META,
  LOG_GUTTER,
  LOG_LABEL_WIDTH,
  faint,
  formatDetailLines,
  formatLogLabel,
  getGlyphs,
  resolvePayload,
  wrapText,
} from "./format";
import type {
  CreateLoggerOptions,
  LogEntry,
  LogKind,
  LogLevel,
  LogMethods,
  Logger,
  SpinnerOptions,
} from "./types";
import { createLoggerSpinner, renderBoxLines } from "./widgets";

export { LOG_GUTTER, LOG_LABEL_WIDTH, formatLogLabel, wrapText };
export type {
  CreateLoggerOptions,
  LogEntry,
  LogLevel,
  LogMethod,
  LogMethods,
  Logger,
  LoggerOptions,
  SpinnerHandle,
  SpinnerOptions,
  TaskSpinner,
} from "./types";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
};

interface LoggerContext {
  readonly stdout: TerminalStream;
  readonly stderr: TerminalStream;
  readonly isTTY: boolean;
  readonly columns?: number;
  readonly theme: Theme;
  readonly color: boolean;
  readonly glyphs: UiGlyphs;
  readonly state: { level: LogLevel };
  readonly scope?: string;
}

const NOOP_ENTRY: LogEntry = Object.freeze({ line: () => NOOP_ENTRY });

const bindLogMethods = <T>(
  fn: (kind: LogKind, msg: unknown, ...details: unknown[]) => T,
): LogMethods<T> => ({
  step: (msg, ...details) => fn("step", msg, ...details),
  info: (msg, ...details) => fn("info", msg, ...details),
  success: (msg, ...details) => fn("success", msg, ...details),
  warn: (msg, ...details) => fn("warn", msg, ...details),
  error: (msg, ...details) => fn("error", msg, ...details),
  debug: (msg, ...details) => fn("debug", msg, ...details),
});

const shouldLog = (
  ctx: LoggerContext,
  level: Exclude<LogLevel, "silent">,
): boolean => LEVEL_PRIORITY[ctx.state.level] >= LEVEL_PRIORITY[level];

function formatScope(ctx: LoggerContext, isDebug: boolean): string {
  if (!ctx.scope) {
    return "";
  }

  return isDebug
    ? faint(ctx.theme, `${ctx.scope} ${ctx.glyphs.sep}`)
    : `${ctx.theme.muted(ctx.scope)} ${faint(ctx.theme, ctx.glyphs.sep)}`;
}

function formatKindLabel(ctx: LoggerContext, kind: LogKind): string {
  const { label, token } = KIND_META[kind];

  return formatLogLabel(label, (text) =>
    kind === "debug"
      ? ctx.theme[token](text)
      : ctx.theme.bold(ctx.theme[token](text)),
  );
}

function emitLog(
  ctx: LoggerContext,
  kind: LogKind,
  rawMessage: unknown,
  ...rawDetails: unknown[]
): LogEntry {
  const meta = KIND_META[kind];
  if (!shouldLog(ctx, meta.level)) {
    return NOOP_ENTRY;
  }

  const isDebug = kind === "debug";
  const { headline, extraLines } = resolvePayload(
    rawMessage,
    rawDetails,
    ctx.theme,
    ctx.color,
    isDebug,
  );
  const stream = meta.stderr ? ctx.stderr : ctx.stdout;
  const scopeText = formatScope(ctx, isDebug);
  const body = isDebug
    ? faint(ctx.theme, headline)
    : kind === "step" || kind === "error"
      ? ctx.theme.bold(headline)
      : headline;
  const prefix = `${LOG_GUTTER}${faint(ctx.theme, ctx.glyphs.bar)} `;

  stream.writeLine(
    `${formatKindLabel(ctx, kind)} ${scopeText ? `${scopeText} ` : ""}${body}`,
  );
  for (const line of extraLines) {
    stream.writeLine(`${prefix}${line}`);
  }

  const entry: LogEntry = {
    line(...values) {
      if (!shouldLog(ctx, meta.level) || values.length === 0) {
        return entry;
      }
      for (const value of values) {
        for (const part of formatDetailLines(
          value,
          ctx.theme,
          ctx.color,
          isDebug,
        )) {
          stream.writeLine(`${prefix}${part}`);
        }
      }

      return entry;
    },
  };

  return entry;
}

function emitBox(
  ctx: LoggerContext,
  kind: LogKind,
  rawMessage: unknown,
  ...rawDetails: unknown[]
): void {
  const meta = KIND_META[kind];
  if (!shouldLog(ctx, meta.level)) {
    return;
  }

  const isDebug = kind === "debug";
  const { headline, extraLines } = resolvePayload(
    rawMessage,
    rawDetails,
    ctx.theme,
    ctx.color,
    isDebug,
  );
  const hasDetails = extraLines.length > 0;
  const styledBody = hasDetails
    ? extraLines.join("\n")
    : isDebug
      ? faint(ctx.theme, headline)
      : ctx.theme.muted(headline);

  const scopeText = formatScope(ctx, isDebug);
  const headerParts = [
    ...(scopeText ? [scopeText] : []),
    ...(hasDetails && headline
      ? [isDebug ? faint(ctx.theme, headline) : ctx.theme.bold(headline)]
      : []),
  ];
  const columns =
    ctx.columns ??
    (meta.stderr ? process.stderr?.columns : process.stdout?.columns) ??
    80;
  const rawLines = renderBoxLines(
    styledBody,
    headerParts.length > 0 ? ` ${headerParts.join(" ")} ` : undefined,
    columns,
    ctx.glyphs,
    ctx.theme,
  );

  const stream = meta.stderr ? ctx.stderr : ctx.stdout;
  const label = formatKindLabel(ctx, kind);
  for (const [index, line] of rawLines.entries()) {
    stream.writeLine(`${index === 0 ? `${label} ` : LOG_GUTTER}${line}`);
  }
}

function createLoggerFromContext(ctx: LoggerContext): Logger {
  const emit = (kind: LogKind, msg: unknown, ...details: unknown[]) =>
    emitLog(ctx, kind, msg, ...details);
  const scopeText = formatScope(ctx, false);
  const createSpinner = (options?: SpinnerOptions) =>
    createLoggerSpinner(
      {
        theme: ctx.theme,
        glyphs: ctx.glyphs,
        write: ctx.stdout.write,
        canLogInfo: () => shouldLog(ctx, "info"),
        canAnimate: () => shouldLog(ctx, "info") && ctx.isTTY,
        scopePrefix: scopeText ? `${scopeText} ` : "",
        emit,
      },
      options,
    );

  return {
    get level() {
      return ctx.state.level;
    },
    set level(level) {
      ctx.state.level = level;
    },
    scope: ctx.scope,
    theme: ctx.theme,
    ...bindLogMethods(emit),
    box: bindLogMethods((kind, msg, ...details) =>
      emitBox(ctx, kind, msg, ...details),
    ),
    raw: (text = "") => {
      if (ctx.state.level !== "silent") {
        ctx.stdout.writeLine(text);
      }
    },
    spinner: createSpinner,
    async task(title, fn, options) {
      const handle = createSpinner(options);
      handle.start(title);
      try {
        const result = await fn(handle);
        if (handle.active) {
          handle.stop(
            typeof result === "string" && result.length > 0
              ? result
              : title.replace(/\.+$/, ""),
          );
        }

        return result;
      } catch (error) {
        if (handle.active) {
          if (options?.errorMessage === undefined) {
            handle.clear();
          } else {
            handle.error(options.errorMessage);
          }
        }

        throw error;
      }
    },
    child: (childScope) =>
      createLoggerFromContext({
        ...ctx,
        scope: ctx.scope ? `${ctx.scope}:${childScope}` : childScope,
      }),
  };
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const term = createTerminal(options.terminal);
  const color = options.color ?? term.color;

  return createLoggerFromContext({
    stdout: term.stdout,
    stderr: term.stderr,
    isTTY: term.isTTY,
    columns: options.terminal?.columns,
    theme: options.theme ?? createTheme(color),
    color,
    glyphs: getGlyphs(options.unicode ?? term.unicode),
    state: { level: options.level ?? "info" },
    scope: options.scope,
  });
}
