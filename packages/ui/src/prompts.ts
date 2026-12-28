import type { State, Validate } from "@clack/core";
import {
  AutocompletePrompt,
  CANCEL_SYMBOL,
  ConfirmPrompt,
  MultiSelectPrompt,
  PasswordPrompt,
  SelectPrompt,
  TextPrompt,
  isCancel,
} from "@clack/core";

import { faint } from "./format";
import type { PromptCommonOptions, PromptOption, RenderStyle } from "./render";
import {
  assertInteractiveTty,
  optionLabel,
  renderCheckOption,
  renderInputLine,
  renderOptionWindow,
  renderPromptFrame,
  renderRadioOption,
  resolveRenderStyle,
} from "./render";

export { CANCEL_SYMBOL, isCancel };
export type { PromptCommonOptions, PromptOption, Validate };

export interface PromptBaseOptions extends PromptCommonOptions {
  readonly message: string;
}

interface ListPromptOptions<Value> extends PromptBaseOptions {
  readonly options: readonly PromptOption<Value>[];
  readonly maxItems?: number;
}

export interface TextPromptOptions extends PromptBaseOptions {
  readonly placeholder?: string;
  readonly defaultValue?: string;
  readonly initialValue?: string;
  readonly validate?: Validate<string>;
}

export interface PasswordPromptOptions extends PromptBaseOptions {
  readonly mask?: string;
  readonly validate?: Validate<string>;
}

export interface ConfirmPromptOptions extends PromptBaseOptions {
  readonly active?: string;
  readonly inactive?: string;
  readonly initialValue?: boolean;
}

export interface SelectPromptOptions<Value> extends ListPromptOptions<Value> {
  readonly initialValue?: Value;
}

export interface MultiSelectPromptOptions<
  Value,
> extends ListPromptOptions<Value> {
  readonly initialValues?: readonly Value[];
  readonly required?: boolean;
  readonly cursorAt?: Value;
  readonly validate?: Validate<Value[]>;
}

export interface AutocompletePromptOptions<
  Value,
> extends ListPromptOptions<Value> {
  readonly placeholder?: string;
  readonly validate?: Validate<Value | Value[]>;
}

type FrameFn = (
  instance: { readonly state: State; readonly error?: string },
  submit: () => string,
  body: () => readonly string[],
  footer?: string,
) => string;

async function runPrompt<Result>(
  opts: PromptBaseOptions,
  create: (
    base: Pick<
      PromptCommonOptions,
      "input" | "output" | "signal" | "accessible"
    >,
    style: RenderStyle,
    frame: FrameFn,
  ) => { prompt: () => Promise<unknown> },
): Promise<Result | typeof CANCEL_SYMBOL> {
  assertInteractiveTty(opts);
  const style = resolveRenderStyle(opts);
  const base = {
    input: opts.input,
    output: opts.output,
    signal: opts.signal,
    accessible: opts.accessible,
  };
  const frame: FrameFn = (instance, submit, body, footer) =>
    renderPromptFrame(instance, opts.message, style, submit, body, footer);

  return (await create(base, style, frame).prompt()) as
    Result | typeof CANCEL_SYMBOL;
}

export const text = (
  opts: TextPromptOptions,
): Promise<string | typeof CANCEL_SYMBOL> =>
  runPrompt(
    opts,
    (base, style, frame) =>
      new TextPrompt({
        ...base,
        defaultValue: opts.defaultValue,
        initialValue: opts.initialValue,
        validate: opts.validate,
        render() {
          return frame(
            this,
            () => this.value ?? "",
            () => [renderInputLine(this, style, opts.placeholder)],
          );
        },
      }),
  );

export const password = (
  opts: PasswordPromptOptions,
): Promise<string | typeof CANCEL_SYMBOL> =>
  runPrompt(
    opts,
    (base, style, frame) =>
      new PasswordPrompt({
        ...base,
        mask: opts.mask ?? (style.unicode ? "•" : "*"),
        validate: opts.validate,
        render() {
          return frame(
            this,
            () => this.masked,
            () => [renderInputLine(this, style)],
          );
        },
      }),
  );

export function confirm(
  opts: ConfirmPromptOptions,
): Promise<boolean | typeof CANCEL_SYMBOL> {
  const activeText = opts.active ?? "Yes";
  const inactiveText = opts.inactive ?? "No";

  return runPrompt(
    opts,
    (base, style, frame) =>
      new ConfirmPrompt({
        ...base,
        active: activeText,
        inactive: inactiveText,
        initialValue: opts.initialValue ?? true,
        render() {
          const yes = renderRadioOption(
            { value: activeText },
            Boolean(this.value),
            style,
          );
          const no = renderRadioOption(
            { value: inactiveText },
            !this.value,
            style,
          );

          return frame(
            this,
            () => (this.value ? activeText : inactiveText),
            () => [`${yes}  ${faint(style.theme, "/")}  ${no}`],
          );
        },
      }),
  );
}

export function select<Value>(
  opts: SelectPromptOptions<Value>,
): Promise<Value | typeof CANCEL_SYMBOL> {
  const options = [...opts.options];

  return runPrompt(
    opts,
    (base, style, frame) =>
      new SelectPrompt({
        ...base,
        options,
        initialValue: opts.initialValue,
        render() {
          return frame(
            this,
            () => {
              const chosen =
                options.find((o) => o.value === this.value) ??
                options[this.cursor];

              return chosen ? optionLabel(chosen) : "";
            },
            () =>
              renderOptionWindow(
                options,
                this.cursor,
                opts.maxItems,
                style,
                (opt, i) => renderRadioOption(opt, i === this.cursor, style),
              ),
          );
        },
      }),
  );
}

export function multiselect<Value>(
  opts: MultiSelectPromptOptions<Value>,
): Promise<Value[] | typeof CANCEL_SYMBOL> {
  const options = [...opts.options];

  return runPrompt(
    opts,
    (base, style, frame) =>
      new MultiSelectPrompt({
        ...base,
        options,
        initialValues: opts.initialValues ? [...opts.initialValues] : undefined,
        required: opts.required ?? true,
        cursorAt: opts.cursorAt,
        validate: opts.validate,
        render() {
          const chosen = this.value ?? [];

          return frame(
            this,
            () =>
              options
                .filter((o) => chosen.includes(o.value))
                .map(optionLabel)
                .join(", "),
            () =>
              renderOptionWindow(
                options,
                this.cursor,
                opts.maxItems,
                style,
                (opt, i) =>
                  renderCheckOption(
                    opt,
                    i === this.cursor,
                    chosen.includes(opt.value),
                    style,
                  ),
              ),
            "space select · enter submit",
          );
        },
      }),
  );
}

export function autocomplete<Value>(
  opts: AutocompletePromptOptions<Value>,
): Promise<Value | typeof CANCEL_SYMBOL> {
  const options = [...opts.options];

  return runPrompt(
    opts,
    (base, style, frame) =>
      new AutocompletePrompt({
        ...base,
        options,
        placeholder: opts.placeholder,
        validate: opts.validate,
        render() {
          return frame(
            this,
            () => {
              const chosen = options.find((o) => o.value === this.value);

              return chosen ? optionLabel(chosen) : String(this.value ?? "");
            },
            () => [
              renderInputLine(this, style, opts.placeholder),
              ...(this.filteredOptions.length === 0
                ? [faint(style.theme, "No matches")]
                : renderOptionWindow(
                    this.filteredOptions,
                    this.cursor,
                    opts.maxItems,
                    style,
                    (opt, i) =>
                      renderRadioOption(opt, i === this.cursor, style),
                  )),
            ],
          );
        },
      }),
  );
}
