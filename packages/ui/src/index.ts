import type { TerminalStream } from "@clerc/terminal";
import {
  createTerminalStream,
  detectColor,
  detectUnicode,
} from "@clerc/terminal";
import type { Theme } from "@clerc/theme";
import { createTheme } from "@clerc/theme";

import {
  KIND_META,
  LOG_GUTTER,
  LOG_LABEL_WIDTH,
  formatDetailLines,
  formatLabel,
  formatLogLabel,
  resolvePayload,
} from "./format";
import type {
  CreateLoggerOptions,
  LogEntry,
  LogKind,
  LogLevel,
  LogMethods,
  Logger,
} from "./types";
import { createLoggerSpinner, renderBoxLines } from "./widgets";

export { LOG_GUTTER, LOG_LABEL_WIDTH, formatLogLabel };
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

interface SharedLoggerState {
  level: LogLevel;
}

interface LoggerConfig {
  readonly stdout: TerminalStream;
  readonly stderr: TerminalStream;
  readonly isTTY: boolean;
  readonly columns?: number;
  readonly color: boolean;
  readonly theme: Theme;
  readonly unicode: boolean;
  readonly state: SharedLoggerState;
}

const NOOP_ENTRY: LogEntry = Object.freeze({
  line: () => NOOP_ENTRY,
});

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

function createLoggerFromConfig(config: LoggerConfig, scope?: string): Logger {
  const { stdout, stderr, isTTY, columns, color, theme, unicode, state } =
    config;
  const bar = unicode ? "│" : "|";
  const sep = unicode ? "›" : ">";
  const faint = (text: string): string => theme.dim(theme.muted(text));

  const shouldLog = (targetLevel: Exclude<LogLevel, "silent">): boolean =>
    LEVEL_PRIORITY[state.level] >= LEVEL_PRIORITY[targetLevel];

  const detailPrefix = `${LOG_GUTTER}${faint(bar)} `;

  function formatScope(isDebug: boolean): string {
    if (!scope) {
      return "";
    }

    return isDebug
      ? `${faint(`${scope} ${sep}`)} `
      : `${theme.muted(scope)} ${faint(sep)} `;
  }

  function createEntry(
    targetLevel: Exclude<LogLevel, "silent">,
    write: (text: string) => void,
    isDebug: boolean,
  ): LogEntry {
    const entry: LogEntry = {
      line(...values) {
        if (!shouldLog(targetLevel) || values.length === 0) {
          return entry;
        }
        for (const value of values) {
          for (const part of formatDetailLines(
            value,
            isDebug,
            theme,
            color,
            faint,
          )) {
            write(`${detailPrefix}${part}`);
          }
        }

        return entry;
      },
    };

    return entry;
  }

  function emit(
    kind: LogKind,
    rawMessage: unknown,
    ...rawDetails: unknown[]
  ): LogEntry {
    const meta = KIND_META[kind];
    if (!shouldLog(meta.level)) {
      return NOOP_ENTRY;
    }

    const isDebug = kind === "debug";
    const { headline, extraLines } = resolvePayload(
      isDebug,
      rawMessage,
      rawDetails,
      theme,
      color,
      faint,
    );
    const stream = meta.stderr ? stderr : stdout;
    const entry = createEntry(meta.level, stream.writeLine, isDebug);

    const label = formatLabel(meta.label, theme, meta.token, !isDebug);
    const scopePrefix = formatScope(isDebug);
    const body = isDebug
      ? faint(headline)
      : kind === "step" || kind === "error"
        ? theme.bold(headline)
        : headline;

    stream.writeLine(`${label} ${scopePrefix}${body}`);
    for (const line of extraLines) {
      stream.writeLine(`${detailPrefix}${line}`);
    }

    return entry;
  }

  function emitBox(
    kind: LogKind,
    rawMessage: unknown,
    ...rawDetails: unknown[]
  ): void {
    const meta = KIND_META[kind];
    if (!shouldLog(meta.level)) {
      return;
    }

    const isDebug = kind === "debug";
    const { headline, extraLines } = resolvePayload(
      isDebug,
      rawMessage,
      rawDetails,
      theme,
      color,
      faint,
    );
    const stream = meta.stderr ? stderr : stdout;

    const hasDetailLines = extraLines.length > 0;
    const styledBody = hasDetailLines
      ? extraLines.join("\n")
      : (isDebug ? faint : theme.muted)(headline);

    const headerParts: string[] = [];
    if (scope) {
      headerParts.push(
        isDebug
          ? faint(`${scope} ${sep}`)
          : `${theme.muted(scope)} ${faint(sep)}`,
      );
    }
    if (hasDetailLines && headline.length > 0) {
      headerParts.push(isDebug ? faint(headline) : theme.bold(headline));
    }
    const styledTitle =
      headerParts.length > 0 ? ` ${headerParts.join(" ")} ` : undefined;

    const streamColumns =
      columns ??
      (meta.stderr ? process.stderr?.columns : process.stdout?.columns) ??
      80;
    const rawLines = renderBoxLines({
      body: styledBody,
      title: styledTitle,
      columns: streamColumns,
      unicode,
      faint,
    });

    const label = formatLabel(meta.label, theme, meta.token, !isDebug);
    for (const [index, line] of rawLines.entries()) {
      stream.writeLine(`${index === 0 ? `${label} ` : LOG_GUTTER}${line}`);
    }
  }

  const createSpinner = (options?: Parameters<Logger["spinner"]>[0]) =>
    createLoggerSpinner({
      options,
      theme,
      unicode,
      write: stdout.write,
      shouldLogInfo: () => shouldLog("info"),
      canAnimate: () => shouldLog("info") && isTTY,
      formatScope: () => formatScope(false),
      emit,
    });

  return {
    get level() {
      return state.level;
    },
    set level(level) {
      state.level = level;
    },
    scope,
    theme,
    ...bindLogMethods(emit),
    box: bindLogMethods(emitBox),
    raw: (text = "") => {
      if (state.level !== "silent") {
        stdout.writeLine(text);
      }
    },
    spinner: (options) => createSpinner(options),
    async task(title, fn, options) {
      const handle = createSpinner(options);
      handle.start(title);
      try {
        const result = await fn(handle);
        if (handle.active) {
          const doneMsg =
            typeof result === "string" && result.length > 0
              ? result
              : title.replace(/\.+$/, "");
          handle.stop(doneMsg);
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
      createLoggerFromConfig(
        config,
        scope ? `${scope}:${childScope}` : childScope,
      ),
  };
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const input = options.terminal;
  const isTTY = input?.isTTY ?? Boolean(process.stdout?.isTTY);
  const color = options.color ?? input?.color ?? detectColor(input?.env, isTTY);
  const unicode =
    options.unicode ?? input?.unicode ?? detectUnicode(input?.env);

  return createLoggerFromConfig(
    {
      stdout:
        input?.stdout ??
        createTerminalStream((text) => {
          process.stdout.write(text);
        }),
      stderr:
        input?.stderr ??
        createTerminalStream((text) => {
          process.stderr.write(text);
        }),
      isTTY,
      columns: input?.columns,
      color,
      theme: options.theme ?? createTheme(color),
      unicode,
      state: {
        level: options.level ?? "info",
      },
    },
    options.scope,
  );
}
