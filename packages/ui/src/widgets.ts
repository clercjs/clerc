import type { Theme } from "@clerc/theme";
import stringWidth from "fast-string-width";

import type { UiGlyphs } from "./format";
import { LOG_GUTTER, LOG_LABEL_WIDTH, faint, wrapText } from "./format";
import type { LogEntry, LogKind, SpinnerHandle, SpinnerOptions } from "./types";

export function renderBoxLines(
  body: string,
  title: string | undefined,
  columns: number,
  glyphs: UiGlyphs,
  theme: Theme,
): string[] {
  const maxInner = Math.max(38, columns - LOG_GUTTER.length - 2);
  const bodyLines = wrapText(body, Math.max(10, maxInner - 4));
  const titleWidth = title ? stringWidth(title) : 0;
  const maxBodyWidth = bodyLines.reduce(
    (max, line) => Math.max(max, stringWidth(line)),
    0,
  );

  let inner = Math.max(maxBodyWidth + 4, titleWidth + 2);
  if (inner % 2 !== 0) {
    inner += 1;
  }

  const { h, v, tl, tr, bl, br } = glyphs.box;
  const top = title
    ? `${faint(theme, `${tl}${h}`)}${title}${faint(theme, `${h.repeat(Math.max(1, inner - 1 - titleWidth))}${tr}`)}`
    : faint(theme, `${tl}${h.repeat(inner)}${tr}`);
  const rows = bodyLines.map(
    (line) =>
      `${faint(theme, v)}  ${line}${" ".repeat(Math.max(0, inner - 2 - stringWidth(line)))}${faint(theme, v)}`,
  );

  return [top, ...rows, faint(theme, `${bl}${h.repeat(inner)}${br}`)];
}

const HIDE_CURSOR = "\x1B[?25l";
const SHOW_CURSOR = "\x1B[?25h";
const CLEAR_LINE = "\r\x1B[2K";

function formatElapsed(startMs: number): string {
  const sec = Math.floor((Date.now() - startMs) / 1000);

  return sec < 60 ? `[${sec}s]` : `[${Math.floor(sec / 60)}m ${sec % 60}s]`;
}

export interface SpinnerHost {
  readonly theme: Theme;
  readonly glyphs: UiGlyphs;
  readonly write: (text: string) => void;
  readonly canLogInfo: () => boolean;
  readonly canAnimate: () => boolean;
  readonly scopePrefix: string;
  readonly emit: (kind: LogKind, msg: unknown) => LogEntry;
}

export function createLoggerSpinner(
  host: SpinnerHost,
  options?: SpinnerOptions,
): SpinnerHandle & { readonly active: boolean } {
  const { theme, glyphs, write, canLogInfo, canAnimate, scopePrefix, emit } =
    host;
  const frames = options?.frames ?? glyphs.spinnerFrames;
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
    const body = currentMsg
      ? `${scopePrefix}${currentMsg}`
      : scopePrefix.trimEnd();
    const suffix =
      indicator === "timer" ? ` ${theme.muted(formatElapsed(startedAt))}` : "";
    write(
      `${CLEAR_LINE}${pad}${theme.bold(theme.brand(frame))} ${body}${suffix}`,
    );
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
      if (!canLogInfo()) {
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
        activeEntry = msg ? emit("step", msg) : undefined;
      }
    },
    message(msg) {
      if (!active) {
        return;
      }
      currentMsg = msg;
      if (timer) {
        renderFrame();
      } else if (msg) {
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
