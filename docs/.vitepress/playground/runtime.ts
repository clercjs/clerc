import {
  ShellCompDirective,
  resolveCompletions,
} from "@clerc/plugin-completions";
import type { Logger } from "@clerc/ui";
import type { Cli, CliModel } from "clerc";
import { createMemoryTerminal, createTerminalStream } from "clerc";

import type { TerminalBlock } from "../components/terminal-render.ts";
import { parseAnsiLines } from "../components/terminal-render.ts";

Error.isError ??= (val: unknown): val is Error => val instanceof Error;

export interface PromptOption {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
  readonly disabled?: boolean;
}

export type PromptValue = string | boolean | readonly string[];

export interface ActivePrompt {
  readonly kind:
    "autocomplete" | "confirm" | "multiselect" | "password" | "select" | "text";
  readonly message: string;
  readonly options?: readonly PromptOption[];
  readonly initialValue?: string | boolean;
  readonly initialValues?: readonly string[];
  readonly required?: boolean;
  readonly active?: string;
  readonly inactive?: string;
  readonly placeholder?: string;
  readonly validate?: (
    value: PromptValue,
  ) => string | undefined | Promise<string | undefined>;
  readonly submit: (value: PromptValue) => void;
  readonly cancel: () => void;
}

export interface LiveRunContext {
  readonly signal: AbortSignal;
  readonly sleep: (ms: number) => Promise<void>;
  readonly setSpinner: (text: string | null) => void;
  readonly task: <T>(
    log: Logger,
    title: string,
    fn: (s: { readonly message: (msg: string) => void }) => Promise<T>,
    options?: { readonly errorMessage?: string },
  ) => Promise<T>;
  readonly select: <T extends string>(options: {
    readonly message: string;
    readonly options: readonly (PromptOption & { readonly value: T })[];
    readonly initialValue?: T;
  }) => Promise<T | symbol>;
  readonly multiselect: <T extends string>(options: {
    readonly message: string;
    readonly options: readonly (PromptOption & { readonly value: T })[];
    readonly initialValues?: readonly T[];
    readonly required?: boolean;
    readonly validate?: (
      value: readonly T[],
    ) => string | undefined | Promise<string | undefined>;
  }) => Promise<T[] | symbol>;
  readonly confirm: (options: {
    readonly message: string;
    readonly active?: string;
    readonly inactive?: string;
    readonly initialValue?: boolean;
  }) => Promise<boolean | symbol>;
  readonly text: (options: {
    readonly message: string;
    readonly placeholder?: string;
    readonly initialValue?: string;
    readonly validate?: (
      value: string,
    ) => string | undefined | Promise<string | undefined>;
  }) => Promise<string | symbol>;
  readonly password: (options: {
    readonly message: string;
    readonly mask?: string;
    readonly validate?: (
      value: string,
    ) => string | undefined | Promise<string | undefined>;
  }) => Promise<string | symbol>;
  readonly autocomplete: <T extends string>(options: {
    readonly message: string;
    readonly options: readonly (PromptOption & { readonly value: T })[];
    readonly placeholder?: string;
  }) => Promise<T | symbol>;
  readonly isCancel: (value: unknown) => value is symbol;
}

export interface ManualSpinnerSpec {
  readonly startText: string;
  readonly messages: readonly string[];
  readonly stopText: string;
  readonly cancelText: string;
  readonly errorText: string;
}

export interface PlaygroundScenario {
  readonly createCli: (live?: LiveRunContext) => Cli;
  readonly source?: string;
  readonly sourceHtml?: string;
  readonly presets: readonly {
    readonly cmd: string;
    readonly label?: string;
  }[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly live?: boolean;
  readonly manualSpinner?: ManualSpinnerSpec;
}

export const SPINNER_FRAMES = ["◒", "◐", "◓", "◑"] as const;

const CANCEL_SYMBOL = Symbol("clerc.playground.cancel");
const ABORT_ERROR = new Error("clerc.playground.abort");

export function tokenizeArgv(raw: string, binName: string): string[] {
  const prefixRe = new RegExp(`^(?:\\$\\s*)?(?:${binName}\\b\\s*)?`);
  const cleaned = raw.trim().replace(prefixRe, "");
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;

  for (const ch of cleaned) {
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

const toBlocks = (rawLines: readonly string[]): readonly TerminalBlock[] =>
  rawLines.length > 0
    ? parseAnsiLines(rawLines)
    : [
        {
          kind: "line",
          spans: [{ text: "(no output)", cls: "t-faint" }],
        },
      ];

export async function runScenarioCli(
  scenario: PlaygroundScenario,
  rawInput: string,
): Promise<{
  readonly exitCode: number;
  readonly blocks: readonly TerminalBlock[];
}> {
  const app = scenario.createCli();
  const binName = app.buildModel().meta.name;
  const argv = tokenizeArgv(rawInput, binName);
  const terminal = createMemoryTerminal({
    color: true,
    unicode: true,
    columns: 68,
    env: scenario.env,
  });

  const result = await app.run(argv, { terminal });
  const rawLines = [...terminal.stdoutLines, ...terminal.stderrLines];

  return {
    exitCode: result.exitCode,
    blocks: toBlocks(rawLines),
  };
}

export async function runScenarioLive(
  scenario: PlaygroundScenario,
  rawInput: string,
  options: {
    readonly signal: AbortSignal;
    readonly onUpdate: (snapshot: {
      readonly blocks: readonly TerminalBlock[];
      readonly spinnerText: string | null;
      readonly prompt: ActivePrompt | null;
    }) => void;
  },
): Promise<{
  readonly exitCode: number;
  readonly blocks: readonly TerminalBlock[];
  readonly aborted: boolean;
}> {
  const { signal, onUpdate } = options;
  let outputBuffer = "";
  let spinnerText: string | null = null;
  let activePrompt: ActivePrompt | null = null;

  function currentLines(): string[] {
    if (outputBuffer.length === 0) {
      return [];
    }

    return (
      outputBuffer.endsWith("\n") ? outputBuffer.slice(0, -1) : outputBuffer
    ).split("\n");
  }

  function emit() {
    if (signal.aborted) {
      return;
    }
    const rawLines = currentLines();
    onUpdate({
      blocks: rawLines.length > 0 ? parseAnsiLines(rawLines) : [],
      spinnerText,
      prompt: activePrompt,
    });
  }

  const baseTerminal = createMemoryTerminal({
    color: true,
    unicode: true,
    columns: 68,
    env: scenario.env,
  });

  const streamingTerminal = {
    ...baseTerminal,
    stdout: createTerminalStream((text) => {
      baseTerminal.stdout.write(text);
      outputBuffer += text;
      emit();
    }),
    stderr: createTerminalStream((text) => {
      baseTerminal.stderr.write(text);
      outputBuffer += text;
      emit();
    }),
  };

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(ABORT_ERROR);

        return;
      }
      let timer: ReturnType<typeof setTimeout>;
      function onAbort() {
        clearTimeout(timer);
        reject(ABORT_ERROR);
      }
      timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });

  function setSpinner(text: string | null) {
    spinnerText = text;
    emit();
  }

  const openPrompt = <T extends PromptValue>(
    spec: Omit<ActivePrompt, "submit" | "cancel">,
    formatAnswer: (val: T) => string,
  ): Promise<T | symbol> =>
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(ABORT_ERROR);

        return;
      }
      function onAbort() {
        activePrompt = null;
        reject(ABORT_ERROR);
      }
      signal.addEventListener("abort", onAbort, { once: true });

      activePrompt = {
        ...spec,
        submit(val) {
          signal.removeEventListener("abort", onAbort);
          activePrompt = null;
          const summary = formatAnswer(val as T);
          const suffix =
            summary.length > 0
              ? ` \u001B[2m\u001B[90m›\u001B[39m\u001B[22m \u001B[90m${summary}\u001B[39m`
              : "";
          outputBuffer += ` \u001B[1m\u001B[32mdone\u001B[39m\u001B[22m ${spec.message}${suffix}\n`;
          emit();
          resolve(val as T);
        },
        cancel() {
          signal.removeEventListener("abort", onAbort);
          activePrompt = null;
          outputBuffer += ` \u001B[1m\u001B[33mwarn\u001B[39m\u001B[22m \u001B[90m${spec.message}\u001B[39m \u001B[2m\u001B[90m›\u001B[39m\u001B[22m \u001B[90mcancelled\u001B[39m\n`;
          emit();
          resolve(CANCEL_SYMBOL);
        },
      };
      emit();
    });

  const live: LiveRunContext = {
    signal,
    sleep,
    setSpinner,
    async task(log, title, fn, taskOptions) {
      const canShow = log.level === "info" || log.level === "debug";
      if (canShow) {
        setSpinner(title);
      }
      try {
        const result = await fn({
          message(msg) {
            if (canShow) {
              setSpinner(msg);
            }
          },
        });
        if (canShow) {
          setSpinner(null);
          const doneMsg =
            typeof result === "string" && result.length > 0
              ? result
              : title.replace(/\.+$/, "");
          log.success(doneMsg);
        }

        return result;
      } catch (error) {
        if (error === ABORT_ERROR) {
          throw error;
        }
        setSpinner(null);
        if (taskOptions?.errorMessage !== undefined) {
          log.error(taskOptions.errorMessage);
        }

        throw error;
      }
    },
    select: ({ message, options: opts, initialValue }) =>
      openPrompt<any>(
        { kind: "select", message, options: opts, initialValue },
        (val) => opts.find((o) => o.value === val)?.label ?? String(val),
      ),
    multiselect: ({
      message,
      options: opts,
      initialValues,
      required = true,
      validate,
    }) =>
      openPrompt<any>(
        {
          kind: "multiselect",
          message,
          options: opts,
          initialValues,
          required,
          validate: validate as ActivePrompt["validate"],
        },
        (vals: readonly string[]) =>
          opts
            .filter((o) => vals.includes(o.value))
            .map((o) => o.label)
            .join(", "),
      ),
    confirm: ({
      message,
      active = "Yes",
      inactive = "No",
      initialValue = true,
    }) =>
      openPrompt<boolean>(
        { kind: "confirm", message, active, inactive, initialValue },
        (val) => (val ? active : inactive),
      ),
    text: ({ message, placeholder, initialValue = "", validate }) =>
      openPrompt<string>(
        {
          kind: "text",
          message,
          placeholder,
          initialValue,
          validate: validate as ActivePrompt["validate"],
        },
        (val) => val,
      ),
    password: ({ message, mask = "•", validate }) =>
      openPrompt<string>(
        {
          kind: "password",
          message,
          validate: validate as ActivePrompt["validate"],
        },
        (val) => mask.repeat(val.length),
      ),
    autocomplete: ({ message, options: opts, placeholder }) =>
      openPrompt<any>(
        { kind: "autocomplete", message, options: opts, placeholder },
        (val) => opts.find((o) => o.value === val)?.label ?? String(val),
      ),
    isCancel: (val): val is symbol => val === CANCEL_SYMBOL,
  };

  const app = scenario.createCli(live);
  const binName = app.buildModel().meta.name;
  const argv = tokenizeArgv(rawInput, binName);

  emit();

  try {
    const result = await app.run(argv, { terminal: streamingTerminal });
    if (signal.aborted) {
      return { exitCode: 0, blocks: [], aborted: true };
    }
    spinnerText = null;
    activePrompt = null;
    emit();

    return {
      exitCode: result.exitCode,
      blocks: toBlocks(currentLines()),
      aborted: false,
    };
  } catch (error) {
    if (error === ABORT_ERROR || signal.aborted) {
      return { exitCode: 0, blocks: [], aborted: true };
    }

    throw error;
  }
}

export interface CompletionEntry {
  readonly value: string;
  readonly insert: string;
  readonly description?: string;
}

export interface CompletionQueryResult {
  readonly prefix: string;
  readonly items: readonly CompletionEntry[];
}

function splitCompletionInput(raw: string): {
  readonly prior: readonly string[];
  readonly current: string;
} {
  const trailingSpace = raw.length === 0 || /\s$/.test(raw);
  const trimmed = raw.trim();
  const parts = trimmed.length === 0 ? [] : trimmed.split(/\s+/);
  const prior = trailingSpace ? parts : parts.slice(0, -1);
  const current = trailingSpace ? "" : (parts.at(-1) ?? "");

  return { prior, current };
}

export async function resolvePlaygroundCompletions(
  model: CliModel,
  raw: string,
  env?: Readonly<Record<string, string | undefined>>,
): Promise<CompletionQueryResult> {
  const { prior, current } = splitCompletionInput(raw);
  const terminal = createMemoryTerminal({ env });
  let resolved = await resolveCompletions(model, [...prior, current], {
    terminal,
  });

  if (resolved.candidates.length === 0 && current.length === 0) {
    resolved = await resolveCompletions(model, [...prior, "--"], { terminal });
  }

  const isFileDirective =
    (resolved.directive &
      (ShellCompDirective.FilterFileExt | ShellCompDirective.FilterDirs)) !==
    0;
  if (isFileDirective) {
    return { prefix: current, items: [] };
  }

  const eqIdx = current.startsWith("-") ? current.indexOf("=") : -1;
  const replacePrefix = eqIdx === -1 ? current : current.slice(eqIdx + 1);
  const noSpace = (resolved.directive & ShellCompDirective.NoSpace) !== 0;

  return {
    prefix: replacePrefix,
    items: resolved.candidates.map((item) => ({
      value: item.value,
      insert: noSpace ? item.value : `${item.value} `,
      description:
        item.description && item.description.length > 0
          ? item.description
          : undefined,
    })),
  };
}

export function computeGhostSuffix(
  raw: string,
  query: CompletionQueryResult,
): string {
  if (raw.length === 0 || /\s$/.test(raw)) {
    return "";
  }
  const hit = query.items.find((item) => item.value !== query.prefix);

  return hit ? hit.insert.slice(query.prefix.length) : "";
}
