import { ValidationError } from "./errors";
import type { ResolveValidationResult } from "./middleware";
import type { SingleType, StrictOptions, UnwrapDefault } from "./schema";
import { isStandardSchema } from "./schema";

export type ContextualOptionValue<V, Allowed, Fallback = Allowed> = [
  V,
] extends [never]
  ? Fallback
  : V extends SingleType
    ? V
    : StrictOptions<V, Allowed>;

export type InferOptionDefault<T, Fallback> = T extends {
  readonly default: infer D;
}
  ? [D] extends [undefined]
    ? Fallback
    : UnwrapDefault<D>
  : Fallback;

export const normalizeSchemaOption = <TOptions extends object>(
  value: SingleType | TOptions,
): TOptions =>
  typeof value === "function" || isStandardSchema(value)
    ? ({ type: value } as TOptions)
    : value;

export function readEnvValue(
  env: Readonly<Record<string, string | undefined>>,
  envName: string | undefined,
): string | undefined {
  const value = envName ? env[envName] : undefined;

  return value !== undefined && value !== "" ? value : undefined;
}

export async function applyResolvedPatch<TEntry>(
  byName: ReadonlyMap<string, TEntry>,
  target: Record<string, unknown>,
  provided: Set<string>,
  patch: Readonly<Record<string, unknown>>,
  resolve: (entry: TEntry, value: unknown) => Promise<unknown>,
): Promise<void> {
  for (const [name, value] of Object.entries(patch)) {
    if (value === undefined || provided.has(name)) {
      continue;
    }
    const entry = byName.get(name);
    if (entry) {
      target[name] = await resolve(entry, value);
      provided.add(name);
    }
  }
}

export async function validateResolvedValue<TEntry>(
  entry: TEntry | undefined,
  unknownTarget: string,
  unknownMessage: string,
  value: unknown,
  resolve: (entry: TEntry, value: unknown) => Promise<unknown>,
): Promise<ResolveValidationResult> {
  if (!entry) {
    const error = new ValidationError(unknownTarget, value, [
      { message: unknownMessage },
    ]);

    return { ok: false, message: error.issues[0].message, error };
  }
  try {
    return { ok: true, value: await resolve(entry, value) };
  } catch (err) {
    if (err instanceof ValidationError) {
      return {
        ok: false,
        message: err.issues[0]?.message ?? err.message,
        error: err,
      };
    }

    throw err;
  }
}
