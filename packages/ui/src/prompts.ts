import type { Validate } from "@clack/core";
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

import type { PromptCommonOptions } from "./render";
import {
  assertInteractiveTty,
  renderActiveFrame,
  renderCollapsed,
  renderOptionWindow,
  renderPlaceholderWithCursor,
  resolveRenderStyle,
} from "./render";

export { CANCEL_SYMBOL, isCancel };
export type { PromptCommonOptions, Validate };

export interface PromptOption<Value> {
  readonly value: Value;
  readonly label?: string;
  readonly hint?: string;
  readonly disabled?: boolean;
}

export interface TextPromptOptions extends PromptCommonOptions {
  readonly message: string;
  readonly placeholder?: string;
  readonly defaultValue?: string;
  readonly initialValue?: string;
  readonly validate?: Validate<string>;
}

export interface PasswordPromptOptions extends PromptCommonOptions {
  readonly message: string;
  readonly mask?: string;
  readonly validate?: Validate<string>;
}

export interface ConfirmPromptOptions extends PromptCommonOptions {
  readonly message: string;
  readonly active?: string;
  readonly inactive?: string;
  readonly initialValue?: boolean;
}

export interface SelectPromptOptions<Value> extends PromptCommonOptions {
  readonly message: string;
  readonly options: readonly PromptOption<Value>[];
  readonly initialValue?: Value;
  readonly maxItems?: number;
}

export interface MultiSelectPromptOptions<Value> extends PromptCommonOptions {
  readonly message: string;
  readonly options: readonly PromptOption<Value>[];
  readonly initialValues?: readonly Value[];
  readonly required?: boolean;
  readonly cursorAt?: Value;
  readonly maxItems?: number;
  readonly validate?: Validate<Value[]>;
}

export interface AutocompletePromptOptions<Value> extends PromptCommonOptions {
  readonly message: string;
  readonly options: readonly PromptOption<Value>[];
  readonly placeholder?: string;
  readonly maxItems?: number;
  readonly validate?: Validate<Value | Value[]>;
}

const optionLabel = <Value>(opt: PromptOption<Value>): string =>
  opt.label ?? String(opt.value);

export async function text(
  opts: TextPromptOptions,
): Promise<string | typeof CANCEL_SYMBOL> {
  assertInteractiveTty(opts);
  const style = resolveRenderStyle(opts);
  const { theme, pointer } = style;

  const prompt = new TextPrompt({
    input: opts.input,
    output: opts.output,
    signal: opts.signal,
    accessible: opts.accessible,
    defaultValue: opts.defaultValue,
    initialValue: opts.initialValue,
    validate: opts.validate,
    render() {
      if (this.state === "submit") {
        return renderCollapsed("submit", opts.message, this.value ?? "", style);
      }
      if (this.state === "cancel") {
        return renderCollapsed("cancel", opts.message, "cancelled", style);
      }

      const cue =
        this.state === "error" ? theme.error(pointer) : theme.bold(pointer);
      const inputDisplay = this.userInput
        ? this.userInputWithCursor
        : opts.placeholder
          ? renderPlaceholderWithCursor(opts.placeholder, theme)
          : this.userInputWithCursor;

      return renderActiveFrame({
        state: this.state,
        message: opts.message,
        bodyLines: [`${cue} ${inputDisplay}`],
        error: this.error,
        style,
      });
    },
  });

  return (await prompt.prompt())!;
}

export async function password(
  opts: PasswordPromptOptions,
): Promise<string | typeof CANCEL_SYMBOL> {
  assertInteractiveTty(opts);
  const style = resolveRenderStyle(opts);
  const { theme, pointer } = style;
  const mask = opts.mask ?? (style.unicode ? "•" : "*");

  const prompt = new PasswordPrompt({
    input: opts.input,
    output: opts.output,
    signal: opts.signal,
    accessible: opts.accessible,
    mask,
    validate: opts.validate,
    render() {
      if (this.state === "submit") {
        return renderCollapsed("submit", opts.message, this.masked, style);
      }
      if (this.state === "cancel") {
        return renderCollapsed("cancel", opts.message, "cancelled", style);
      }

      const cue =
        this.state === "error" ? theme.error(pointer) : theme.bold(pointer);

      return renderActiveFrame({
        state: this.state,
        message: opts.message,
        bodyLines: [`${cue} ${this.userInputWithCursor}`],
        error: this.error,
        style,
      });
    },
  });

  return (await prompt.prompt())!;
}

export async function confirm(
  opts: ConfirmPromptOptions,
): Promise<boolean | typeof CANCEL_SYMBOL> {
  assertInteractiveTty(opts);
  const style = resolveRenderStyle(opts);
  const { theme, radioActive, radioInactive, faint } = style;
  const activeText = opts.active ?? "Yes";
  const inactiveText = opts.inactive ?? "No";

  const prompt = new ConfirmPrompt({
    input: opts.input,
    output: opts.output,
    signal: opts.signal,
    accessible: opts.accessible,
    active: activeText,
    inactive: inactiveText,
    initialValue: opts.initialValue ?? true,
    render() {
      if (this.state === "submit") {
        return renderCollapsed(
          "submit",
          opts.message,
          this.value ? activeText : inactiveText,
          style,
        );
      }
      if (this.state === "cancel") {
        return renderCollapsed("cancel", opts.message, "cancelled", style);
      }

      const yes = this.value
        ? `${theme.bold(radioActive)} ${theme.bold(activeText)}`
        : `${faint(radioInactive)} ${theme.muted(activeText)}`;
      const no = this.value
        ? `${faint(radioInactive)} ${theme.muted(inactiveText)}`
        : `${theme.bold(radioActive)} ${theme.bold(inactiveText)}`;

      return renderActiveFrame({
        state: this.state,
        message: opts.message,
        bodyLines: [`${yes}  ${faint("/")}  ${no}`],
        error: this.error,
        style,
      });
    },
  });

  return (await prompt.prompt())!;
}

export async function select<Value>(
  opts: SelectPromptOptions<Value>,
): Promise<Value | typeof CANCEL_SYMBOL> {
  assertInteractiveTty(opts);
  const style = resolveRenderStyle(opts);
  const { theme, radioActive, radioInactive, faint } = style;
  const options = [...opts.options];

  const prompt = new SelectPrompt({
    input: opts.input,
    output: opts.output,
    signal: opts.signal,
    accessible: opts.accessible,
    options,
    initialValue: opts.initialValue,
    render() {
      const selected = options[this.cursor];
      if (this.state === "submit") {
        const chosen = options.find((o) => o.value === this.value) ?? selected;

        return renderCollapsed(
          "submit",
          opts.message,
          chosen ? optionLabel(chosen) : "",
          style,
        );
      }
      if (this.state === "cancel") {
        return renderCollapsed("cancel", opts.message, "cancelled", style);
      }

      const bodyLines = renderOptionWindow({
        items: options,
        cursor: this.cursor,
        maxItems: opts.maxItems,
        style,
        renderItem: (opt, index) => {
          const label = optionLabel(opt);
          if (opt.disabled) {
            const hint = opt.hint ? `  ${faint(opt.hint)}` : "";

            return `${faint(radioInactive)} ${faint(label)}${hint}`;
          }
          if (index === this.cursor) {
            const hint = opt.hint ? `  ${theme.muted(opt.hint)}` : "";

            return `${theme.bold(radioActive)} ${theme.bold(label)}${hint}`;
          }

          return `${faint(radioInactive)} ${theme.muted(label)}`;
        },
      });

      return renderActiveFrame({
        state: this.state,
        message: opts.message,
        bodyLines,
        error: this.error,
        style,
      });
    },
  });

  return (await prompt.prompt()) as Value | typeof CANCEL_SYMBOL;
}

export async function multiselect<Value>(
  opts: MultiSelectPromptOptions<Value>,
): Promise<Value[] | typeof CANCEL_SYMBOL> {
  assertInteractiveTty(opts);
  const style = resolveRenderStyle(opts);
  const { theme, checkSelected, checkUnselected, faint } = style;
  const options = [...opts.options];

  const prompt = new MultiSelectPrompt({
    input: opts.input,
    output: opts.output,
    signal: opts.signal,
    accessible: opts.accessible,
    options,
    initialValues: opts.initialValues ? [...opts.initialValues] : undefined,
    required: opts.required ?? true,
    cursorAt: opts.cursorAt,
    validate: opts.validate,
    render() {
      const chosenValues = this.value ?? [];
      if (this.state === "submit") {
        const labels = options
          .filter((o) => chosenValues.includes(o.value))
          .map(optionLabel);

        return renderCollapsed(
          "submit",
          opts.message,
          labels.join(", "),
          style,
        );
      }
      if (this.state === "cancel") {
        return renderCollapsed("cancel", opts.message, "cancelled", style);
      }

      const bodyLines = renderOptionWindow({
        items: options,
        cursor: this.cursor,
        maxItems: opts.maxItems,
        style,
        renderItem: (opt, index) => {
          const label = optionLabel(opt);
          const isSelected = chosenValues.includes(opt.value);
          const isActive = index === this.cursor;

          if (opt.disabled) {
            const hint = opt.hint ? `  ${faint(opt.hint)}` : "";

            return `${faint(checkUnselected)} ${faint(label)}${hint}`;
          }
          const icon = isSelected
            ? theme.success(checkSelected)
            : isActive
              ? theme.bold(checkUnselected)
              : faint(checkUnselected);
          const textLabel = isActive
            ? theme.bold(label)
            : isSelected
              ? label
              : theme.muted(label);
          const hint = isActive && opt.hint ? `  ${theme.muted(opt.hint)}` : "";

          return `${icon} ${textLabel}${hint}`;
        },
      });

      return renderActiveFrame({
        state: this.state,
        message: opts.message,
        bodyLines,
        error: this.error,
        footer: "space select · enter submit",
        style,
      });
    },
  });

  return (await prompt.prompt())!;
}

export async function autocomplete<Value>(
  opts: AutocompletePromptOptions<Value>,
): Promise<Value | typeof CANCEL_SYMBOL> {
  assertInteractiveTty(opts);
  const style = resolveRenderStyle(opts);
  const { theme, pointer, radioActive, radioInactive, faint } = style;
  const options = [...opts.options];

  const prompt = new AutocompletePrompt({
    input: opts.input,
    output: opts.output,
    signal: opts.signal,
    accessible: opts.accessible,
    options,
    placeholder: opts.placeholder,
    validate: opts.validate,
    render() {
      if (this.state === "submit") {
        const chosen = options.find((o) => o.value === this.value);

        return renderCollapsed(
          "submit",
          opts.message,
          chosen ? optionLabel(chosen) : String(this.value ?? ""),
          style,
        );
      }
      if (this.state === "cancel") {
        return renderCollapsed("cancel", opts.message, "cancelled", style);
      }

      const cue =
        this.state === "error" ? theme.error(pointer) : theme.bold(pointer);
      const searchLine = this.userInput
        ? `${cue} ${this.userInputWithCursor}`
        : opts.placeholder
          ? `${cue} ${renderPlaceholderWithCursor(opts.placeholder, theme)}`
          : `${cue} ${this.userInputWithCursor}`;

      const listLines =
        this.filteredOptions.length === 0
          ? [faint("No matches")]
          : renderOptionWindow({
              items: this.filteredOptions,
              cursor: this.cursor,
              maxItems: opts.maxItems,
              style,
              renderItem: (opt, index) => {
                const label = optionLabel(opt);
                if (index === this.cursor) {
                  const hint = opt.hint ? `  ${theme.muted(opt.hint)}` : "";

                  return `${theme.bold(radioActive)} ${theme.bold(label)}${hint}`;
                }

                return `${faint(radioInactive)} ${theme.muted(label)}`;
              },
            });

      return renderActiveFrame({
        state: this.state,
        message: opts.message,
        bodyLines: [searchLine, ...listLines],
        error: this.error,
        style,
      });
    },
  });

  return (await prompt.prompt()) as Value | typeof CANCEL_SYMBOL;
}
