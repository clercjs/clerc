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
    prompt?: boolean | PromptFieldOptions;
  }
  interface ArgCustomMeta {
    prompt?: boolean | PromptFieldOptions;
  }
}

export interface FallbackPromptsOptions extends PromptCommonOptions {
  readonly when?: (ctx: ResolveContext) => boolean;
  readonly cancelCode?: number;
}

const defaultWhen = (ctx: ResolveContext): boolean =>
  ctx.terminal.isTTY && ctx.terminal.isInputTTY && !ctx.terminal.env.CI;

function extractStringEnum(
  jsonSchema: Record<string, unknown>,
  isArray: boolean,
): readonly string[] | undefined {
  const source =
    isArray && typeof jsonSchema.items === "object" && jsonSchema.items !== null
      ? (jsonSchema.items as Record<string, unknown>)
      : jsonSchema;

  if (
    Array.isArray(source.enum) &&
    source.enum.length > 0 &&
    source.enum.every((item): item is string => typeof item === "string")
  ) {
    return source.enum;
  }

  return undefined;
}

function resolveFieldMeta(
  meta: Record<string, unknown> | undefined,
): false | PromptFieldOptions | undefined {
  const raw = meta?.prompt;
  if (raw === false) {
    return false;
  }
  if (raw && typeof raw === "object") {
    return raw;
  }

  return undefined;
}

async function promptForField(params: {
  readonly label: string;
  readonly description?: string;
  readonly isBoolean: boolean;
  readonly isArray: boolean;
  readonly jsonSchema: Record<string, unknown>;
  readonly fieldMeta?: PromptFieldOptions;
  readonly common: PromptCommonOptions;
  readonly validate: (value: unknown) => Promise<ResolveValidationResult>;
}): Promise<unknown> {
  const {
    label,
    description,
    isBoolean,
    isArray,
    jsonSchema,
    fieldMeta,
    common,
    validate,
  } = params;
  const message = fieldMeta?.message ?? description ?? `Enter ${label}`;

  const enumValues = extractStringEnum(jsonSchema, isArray);
  const selectOptions: readonly PromptOption<string>[] | undefined =
    fieldMeta?.options ?? enumValues?.map((value) => ({ value, label: value }));

  if (selectOptions && selectOptions.length > 0) {
    if (isArray) {
      return multiselect({
        ...common,
        message,
        options: selectOptions,
        required: true,
        validate: async (values) => {
          const res = await validate(values ?? []);

          return res.ok ? undefined : res.message;
        },
      });
    }

    return select({
      ...common,
      message,
      options: selectOptions,
    });
  }

  if (isBoolean) {
    return confirm({
      ...common,
      message,
      active: fieldMeta?.active,
      inactive: fieldMeta?.inactive,
    });
  }

  async function validateText(raw: string | undefined) {
    const res = await validate(raw ?? "");

    return res.ok ? undefined : res.message;
  }

  if (fieldMeta?.password) {
    return password({
      ...common,
      message,
      validate: validateText,
    });
  }

  return text({
    ...common,
    message,
    placeholder: fieldMeta?.placeholder,
    validate: validateText,
  });
}

const buildCommonOptions = (
  ctx: ResolveContext,
  opts: FallbackPromptsOptions,
): PromptCommonOptions => ({
  input: opts.input,
  output: opts.output,
  signal: opts.signal,
  accessible: opts.accessible,
  theme: opts.theme ?? ctx.log.theme,
  color: opts.color ?? ctx.terminal.color,
  unicode: opts.unicode ?? ctx.terminal.unicode,
});

export function fallbackPrompts(
  options: FallbackPromptsOptions = {},
): Middleware {
  const shouldPrompt = options.when ?? defaultWhen;
  const cancelCode = options.cancelCode ?? 130;

  return middleware({
    async resolve(ctx) {
      if (
        (ctx.missing.args.length === 0 && ctx.missing.flags.length === 0) ||
        !shouldPrompt(ctx)
      ) {
        return;
      }

      const common = buildCommonOptions(ctx, options);
      const args: Record<string, unknown> = {};
      const flags: Record<string, unknown> = {};

      for (const arg of ctx.missing.args) {
        const fieldMeta = resolveFieldMeta(arg.meta);
        if (fieldMeta === false) {
          continue;
        }
        const value = await promptForField({
          label: arg.rawName,
          description: arg.description,
          isBoolean: false,
          isArray: arg.isVariadic,
          jsonSchema: arg.toJsonSchema(),
          fieldMeta,
          common,
          validate: (v) => ctx.validateArg(arg.name, v),
        });
        if (isCancel(value)) {
          ctx.exit(cancelCode);
        }
        args[arg.name] = value;
      }

      for (const flag of ctx.missing.flags) {
        const fieldMeta = resolveFieldMeta(flag.meta);
        if (fieldMeta === false) {
          continue;
        }
        const value = await promptForField({
          label: flag.target,
          description: flag.description,
          isBoolean: flag.kind === "boolean",
          isArray: flag.kind === "array",
          jsonSchema: flag.toJsonSchema(),
          fieldMeta,
          common,
          validate: (v) => ctx.validateFlag(flag.name, v),
        });
        if (isCancel(value)) {
          ctx.exit(cancelCode);
        }
        flags[flag.name] = value;
      }

      return { args, flags };
    },
  });
}
