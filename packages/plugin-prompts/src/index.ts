import type { PromptCommonOptions, PromptOption } from "@clerc/ui/prompts";
import {
  confirm,
  isCancel,
  multiselect,
  password,
  select,
  text,
} from "@clerc/ui/prompts";
import type {
  Middleware,
  ResolveContext,
  ResolveValidationResult,
} from "clerc";
import { middleware } from "clerc";
import { extractStringEnum } from "clerc/tooling";

export interface PromptFieldOptions {
  readonly message?: string;
  readonly placeholder?: string;
  readonly password?: boolean;
  readonly active?: string;
  readonly inactive?: string;
  readonly options?: readonly PromptOption<string>[];
}

declare module "clerc" {
  interface FlagCustomMeta {
    readonly prompt?: boolean | PromptFieldOptions;
  }
  interface ArgCustomMeta {
    readonly prompt?: boolean | PromptFieldOptions;
  }
}

export interface FallbackPromptsOptions extends PromptCommonOptions {
  readonly when?: (ctx: ResolveContext) => boolean;
  readonly cancelCode?: number;
}

interface PromptField {
  readonly label: string;
  readonly description?: string;
  readonly isBoolean?: boolean;
  readonly isArray?: boolean;
  readonly toJsonSchema: () => Record<string, unknown>;
  readonly validate: (value: unknown) => Promise<ResolveValidationResult>;
}

const defaultWhen = (ctx: ResolveContext): boolean =>
  ctx.terminal.isTTY && ctx.terminal.isInputTTY && !ctx.terminal.isCI;

const toPromptValidator =
  <T>(
    validate: (value: unknown) => Promise<ResolveValidationResult>,
    fallback: T,
  ) =>
  async (raw: T | undefined): Promise<string | undefined> => {
    const res = await validate(raw ?? fallback);

    return res.ok ? undefined : res.message;
  };

async function promptForField(
  field: PromptField,
  fieldMeta: PromptFieldOptions | undefined,
  common: PromptCommonOptions,
): Promise<unknown> {
  const message =
    fieldMeta?.message ?? field.description ?? `Enter ${field.label}`;
  const selectOptions: readonly PromptOption<string>[] | undefined =
    fieldMeta?.options ??
    extractStringEnum(field.toJsonSchema())?.map((value) => ({
      value,
      label: value,
    }));

  if (selectOptions && selectOptions.length > 0) {
    return field.isArray
      ? multiselect({
          ...common,
          message,
          options: selectOptions,
          required: true,
          validate: toPromptValidator<string[]>(field.validate, []),
        })
      : select({ ...common, message, options: selectOptions });
  }

  if (field.isBoolean) {
    return confirm({
      ...common,
      message,
      active: fieldMeta?.active,
      inactive: fieldMeta?.inactive,
    });
  }

  const validate = toPromptValidator(field.validate, "");

  return fieldMeta?.password
    ? password({ ...common, message, validate })
    : text({
        ...common,
        message,
        placeholder: fieldMeta?.placeholder,
        validate,
      });
}

export function fallbackPrompts(
  options: FallbackPromptsOptions = {},
): Middleware {
  const { when = defaultWhen, cancelCode = 130, ...promptOptions } = options;

  return middleware({
    async resolve(ctx) {
      if (
        (ctx.missing.args.length === 0 && ctx.missing.flags.length === 0) ||
        !when(ctx)
      ) {
        return;
      }

      const common: PromptCommonOptions = {
        ...promptOptions,
        theme: promptOptions.theme ?? ctx.log.theme,
        color: promptOptions.color ?? ctx.terminal.color,
        unicode: promptOptions.unicode ?? ctx.terminal.unicode,
      };

      async function collect<
        T extends {
          readonly name: string;
          readonly meta?: { readonly prompt?: boolean | PromptFieldOptions };
        },
      >(
        items: readonly T[],
        toField: (item: T) => PromptField,
      ): Promise<Record<string, unknown>> {
        const values: Record<string, unknown> = {};
        for (const item of items) {
          const promptMeta = item.meta?.prompt;
          if (promptMeta === false) {
            continue;
          }
          const value = await promptForField(
            toField(item),
            typeof promptMeta === "object" ? promptMeta : undefined,
            common,
          );
          if (isCancel(value)) {
            ctx.exit(cancelCode);
          }
          values[item.name] = value;
        }

        return values;
      }

      const args = await collect(ctx.missing.args, (arg) => ({
        label: arg.rawName,
        description: arg.description,
        isArray: arg.isVariadic,
        toJsonSchema: arg.toJsonSchema,
        validate: (v) => ctx.validateArg(arg.name, v),
      }));

      const flags = await collect(ctx.missing.flags, (flag) => ({
        label: flag.target,
        description: flag.description,
        isBoolean: flag.kind === "boolean",
        isArray: flag.kind === "array",
        toJsonSchema: flag.toJsonSchema,
        validate: (v) => ctx.validateFlag(flag.name, v),
      }));

      return { args, flags };
    },
  });
}
