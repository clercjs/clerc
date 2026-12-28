import type { Theme } from "@clerc/theme";
import stringWidth from "fast-string-width";

import { LOG_GUTTER, LOG_LABEL_WIDTH } from "./format";
import type { LogEntry, LogKind, SpinnerHandle, SpinnerOptions } from "./types";

function wrapBoxLine(line: string, maxWidth: number): string[] {
  if (stringWidth(line) <= maxWidth) {
    return [line];
  }
  const words = line.split(/(\s+)/);
  const out: string[] = [];
  let current = "";
  let currentWidth = 0;

  for (const part of words) {
    if (!part) {
      continue;
    }
    const partWidth = stringWidth(part);
    if (currentWidth === 0) {
      if (part.trim().length === 0) {
        continue;
      }
      current = part;
      currentWidth = partWidth;
    } else if (currentWidth + partWidth <= maxWidth) {
      current += part;
      currentWidth += partWidth;
    } else {
      out.push(current.trimEnd());
      if (part.trim().length === 0) {
        current = "";
        currentWidth = 0;
      } else {
        current = part;
        currentWidth = partWidth;
      }
    }
  }
  if (current.length > 0) {
    out.push(current.trimEnd());
  }

  return out.length > 0 ? out : [""];
}

export function renderBoxLines(options: {
  readonly body: string;
  readonly title?: string;
  readonly columns: number;
  readonly unicode: boolean;
  readonly faint: (text: string) => string;
}): string[] {
  const { body, title = "", columns, unicode, faint } = options;
  const maxInner = Math.max(38, columns - LOG_GUTTER.length - 2);
  const maxContent = Math.max(10, maxInner - 4);
  const bodyLines = body
    .split("\n")
    .flatMap((line) => wrapBoxLine(line, maxContent));

  const titleWidth = title ? stringWidth(title) : 0;
  const maxBodyWidth = bodyLines.reduce(
    (max, line) => Math.max(max, stringWidth(line)),
    0,
  );

  let inner = Math.max(maxBodyWidth + 4, titleWidth + 2);
  if (inner % 2 !== 0) {
    inner += 1;
  }

  const h = unicode ? "─" : "-";
  const v = unicode ? "│" : "|";
  const tl = unicode ? "╭" : "+";
  const tr = unicode ? "╮" : "+";
  const bl = unicode ? "╰" : "+";
  const br = unicode ? "╯" : "+";

  const top = title
    ? `${faint(`${tl}${h}`)}${title}${faint(`${h.repeat(Math.max(1, inner - 1 - titleWidth))}${tr}`)}`
    : faint(`${tl}${h.repeat(inner)}${tr}`);

  const rows = bodyLines.map((line) => {
    const pad = Math.max(0, inner - 2 - stringWidth(line));

    return `${faint(v)}  ${line}${" ".repeat(pad)}${faint(v)}`;
  });

  const bottom = faint(`${bl}${h.repeat(inner)}${br}`);

  return [top, ...rows, bottom];
}

const HIDE_CURSOR = "\x1B[?25l";
const SHOW_CURSOR = "\x1B[?25h";
const CLEAR_LINE = "\r\x1B[2K";

function formatElapsed(startMs: number): string {
  const sec = Math.floor((Date.now() - startMs) / 1000);
  if (sec < 60) {
    return `[${sec}s]`;
  }
  const min = Math.floor(sec / 60);

  return `[${min}m ${sec % 60}s]`;
}

export function createLoggerSpinner(params: {
  readonly options?: SpinnerOptions;
  readonly theme: Theme;
  readonly unicode: boolean;
  readonly write: (text: string) => void;
  readonly shouldLogInfo: () => boolean;
  readonly canAnimate: () => boolean;
  readonly formatScope: () => string;
  readonly emit: (kind: LogKind, msg: unknown) => LogEntry;
}): SpinnerHandle & { readonly active: boolean } {
  const {
    options,
    theme,
    unicode,
    write,
    shouldLogInfo,
    canAnimate,
    formatScope,
    emit,
  } = params;

  const frames =
    options?.frames ?? (unicode ? ["◒", "◐", "◓", "◑"] : ["-", "\\", "|", "/"]);
  const delay = options?.delay ?? 80;
  const indicator = options?.indicator ?? "dots";

  let active = false;
  let cancelled = false;
  let activeEntry: LogEntry | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let frameIndex = 0;
  let startedAt = 0;
  let currentMsg = "";
  let abortCleanup: (() => void) | undefined;

  function renderFrame(): void {
    const frame = frames[frameIndex % frames.length] ?? frames[0] ?? "*";
    frameIndex += 1;
    const pad = " ".repeat(
      Math.max(0, LOG_LABEL_WIDTH - 1 - stringWidth(frame)),
    );
    const styledFrame = `${pad}${theme.bold(theme.brand(frame))}`;
    const scopePrefix = formatScope();
    const body =
      currentMsg.length > 0
        ? `${scopePrefix}${currentMsg}`
        : scopePrefix.trimEnd();
    const suffix =
      indicator === "timer" ? ` ${theme.muted(formatElapsed(startedAt))}` : "";
    write(`${CLEAR_LINE}${styledFrame} ${body}${suffix}`);
  }

  function finish(): void {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
      write(`${CLEAR_LINE}${SHOW_CURSOR}`);
    }
    abortCleanup?.();
    abortCleanup = undefined;
    active = false;
    activeEntry = undefined;
  }

  return {
    start(msg = "") {
      finish();
      cancelled = false;
      if (!shouldLogInfo()) {
        return;
      }
      active = true;
      currentMsg = msg;
      if (canAnimate()) {
        frameIndex = 0;
        startedAt = Date.now();
        write(HIDE_CURSOR);
        renderFrame();
        timer = setInterval(renderFrame, delay);
        timer.unref?.();
        if (options?.signal) {
          function onAbort() {
            finish();
            cancelled = true;
            emit("warn", options?.cancelMessage ?? "Cancelled");
          }
          if (options.signal.aborted) {
            onAbort();
          } else {
            options.signal.addEventListener("abort", onAbort, { once: true });
            abortCleanup = () =>
              options.signal?.removeEventListener("abort", onAbort);
          }
        }
      } else {
        activeEntry = msg.length > 0 ? emit("step", msg) : undefined;
      }
    },
    message(msg) {
      if (!active) {
        return;
      }
      currentMsg = msg;
      if (timer) {
        renderFrame();
      } else if (msg.length > 0) {
        activeEntry?.line(msg);
      }
    },
    stop(msg) {
      finish();
      if (msg) {
        emit("success", msg);
      }
    },
    error(msg) {
      finish();
      emit("error", msg ?? options?.errorMessage ?? "Failed");
    },
    cancel(msg) {
      finish();
      cancelled = true;
      emit("warn", msg ?? options?.cancelMessage ?? "Cancelled");
    },
    clear: finish,
    get isCancelled() {
      return cancelled;
    },
    get active() {
      return active;
    },
  };
}
