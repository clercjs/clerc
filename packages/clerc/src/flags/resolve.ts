import {
  MissingFlagValueError,
  MissingRequiredFlagError,
  UnknownFlagError,
  ValidationError,
} from "../errors";
import type { ResolveValidationResult } from "../middleware";
import type { FlagValues, InvalidFlagValue } from "../parser";
import { IMPLICIT_FLAG_VALUE } from "../parser";
import type { FlagKind } from "../schema";
import {
  convertArrayValue,
  convertBoolean,
  convertCounter,
  convertItemList,
  convertResolvedSingle,
} from "../schema";
import { findClosest } from "../suggest";
import { evaluateDefault, formatFlagName, kebabCase } from "../utils";
import {
  applyResolvedPatch,
  readEnvValue,
  validateResolvedValue,
} from "../value-pipeline";
import type {
  CompiledFlagEntry,
  CompiledFlags,
  FlagResolutionState,
} from "./types";

const implicitDefault = (kind: FlagKind): unknown =>
  kind === "array"
    ? []
    : kind === "boolean"
      ? false
      : kind === "counter"
        ? 0
        : undefined;

async function resolveTypedFlagValue(
  entry: CompiledFlagEntry,
  value: unknown,
  strictArray = false,
): Promise<unknown> {
  switch (entry.kind) {
    case "boolean": {
      return convertBoolean(value, entry.target);
    }
    case "counter": {
      return convertCounter(value, entry.target);
    }
    case "array": {
      return convertArrayValue(entry.convert, entry.target, value, {
        strict: strictArray,
        delimiter: entry.delimiter,
        constraints: entry,
      });
    }
    case "single": {
      return convertResolvedSingle(entry.convert, entry.target, value);
    }
  }
}

export async function resolveExplicitFlags(
  compiled: CompiledFlags,
  rawFlags: FlagValues,
  explicitlyProvided: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): Promise<FlagResolutionState> {
  const flags: Record<string, unknown> = {};
  const provided = new Set<string>(explicitlyProvided);

  for (const entry of compiled.entries) {
    const { name, kind, target, convert } = entry;
    const rawValue = Object.hasOwn(rawFlags, name) ? rawFlags[name] : undefined;

    if (provided.has(name)) {
      if (rawValue === IMPLICIT_FLAG_VALUE) {
        flags[name] = evaluateDefault(entry.implicitValue);
      } else if (kind === "boolean" || kind === "counter") {
        flags[name] = rawValue;
      } else if (kind === "array") {
        const rawList = rawValue as string[];
        const items = entry.delimiter
          ? rawList.flatMap((v) => v.split(entry.delimiter!))
          : rawList;
        flags[name] = await convertItemList(convert, target, items, entry);
      } else {
        flags[name] = convert ? await convert(rawValue, target) : rawValue;
      }

      continue;
    }

    const envValue = readEnvValue(env, entry.env);
    if (envValue !== undefined) {
      provided.add(name);
      flags[name] = await resolveTypedFlagValue(entry, envValue);
    }
  }

  return { flags, provided };
}

function buildUnknownFlagHints(
  unknownTokens: readonly string[],
  knownFlagNames: readonly string[],
): string[] {
  const hints: string[] = [];
  for (const token of unknownTokens) {
    const bare = token.startsWith("--")
      ? token.slice(2)
      : token.startsWith("-")
        ? token.slice(1)
        : token;
    if (bare.length <= 1) {
      continue;
    }
    const suggestion = findClosest(kebabCase(bare), knownFlagNames, 3);
    if (suggestion) {
      hints.push(`a similar option exists: '${formatFlagName(suggestion)}'`);
    }
  }

  return hints;
}

export async function resolveStructuredFlags(
  compiled: CompiledFlags,
  knownFlagNames: readonly string[],
  inputFlags: Readonly<Record<string, unknown>> | undefined,
  env: Readonly<Record<string, string | undefined>> = {},
  strictFlags = true,
): Promise<{
  readonly state: FlagResolutionState;
  readonly unknown: Record<string, unknown>;
}> {
  const flags: Record<string, unknown> = {};
  const provided = new Set<string>();
  const unknown: Record<string, unknown> = Object.create(null);

  if (inputFlags) {
    const unknownKeys: string[] = [];
    for (const [key, value] of Object.entries(inputFlags)) {
      if (value !== undefined && !compiled.byName.has(key)) {
        unknown[key] = value;
        unknownKeys.push(key);
      }
    }
    if (strictFlags && unknownKeys.length > 0) {
      throw new UnknownFlagError(
        unknownKeys,
        buildUnknownFlagHints(unknownKeys, knownFlagNames),
      );
    }
  }

  for (const entry of compiled.entries) {
    const { name, target } = entry;
    const rawValue =
      inputFlags && Object.hasOwn(inputFlags, name)
        ? inputFlags[name]
        : undefined;
    if (rawValue === undefined) {
      const envValue = readEnvValue(env, entry.env);
      if (envValue !== undefined) {
        provided.add(name);
        flags[name] = await resolveTypedFlagValue(entry, envValue);
      }
    } else {
      provided.add(name);
      if (rawValue === IMPLICIT_FLAG_VALUE) {
        if (entry.implicitValue === undefined) {
          throw new ValidationError(target, rawValue, [
            { message: "option does not accept an implicit value" },
          ]);
        }
        flags[name] = evaluateDefault(entry.implicitValue);
      } else {
        flags[name] = await resolveTypedFlagValue(entry, rawValue, true);
      }
    }
  }

  return { state: { flags, provided }, unknown };
}

export const applyResolvedFlags = (
  compiled: CompiledFlags,
  state: FlagResolutionState,
  patch: Readonly<Record<string, unknown>>,
): Promise<void> =>
  applyResolvedPatch(
    compiled.byName,
    state.flags,
    state.provided,
    patch,
    resolveTypedFlagValue,
  );

export function finalizeCompiledFlags(
  compiled: CompiledFlags,
  state: FlagResolutionState,
): {
  readonly flags: Record<string, unknown>;
  readonly missingRequired: string[];
  readonly provided: Set<string>;
} {
  const missingRequired: string[] = [];
  for (const entry of compiled.entries) {
    if (state.provided.has(entry.name)) {
      continue;
    }
    if (entry.default !== undefined) {
      state.flags[entry.name] = evaluateDefault(entry.default);
    } else if (entry.required) {
      missingRequired.push(entry.name);
    } else {
      state.flags[entry.name] = implicitDefault(entry.kind);
    }
  }

  return { flags: state.flags, missingRequired, provided: state.provided };
}

export function validateFlagValue(
  compiled: CompiledFlags,
  name: string,
  value: unknown,
): Promise<ResolveValidationResult> {
  const target = formatFlagName(name);

  return validateResolvedValue(
    compiled.byName.get(name),
    target,
    `unknown option '${target}'`,
    value,
    resolveTypedFlagValue,
  );
}

export function warnFlagDeprecations(
  compiled: CompiledFlags,
  provided: ReadonlySet<string>,
  warn: (message: string) => void,
): void {
  for (const name of provided) {
    const entry = compiled.byName.get(name);
    if (!entry?.deprecated) {
      continue;
    }
    const reason =
      typeof entry.deprecated === "string" ? `: ${entry.deprecated}` : "";
    warn(`Option '${entry.target}' is deprecated${reason}`);
  }
}

export function validateParsedFlags(
  compiled: CompiledFlags,
  knownFlagNames: readonly string[],
  parsed: {
    readonly unknown: Readonly<Record<string, unknown>>;
    readonly unknownFlags?: readonly string[];
    readonly missingValueFlags: readonly string[];
    readonly missingValueCandidates?: Readonly<Record<string, string>>;
    readonly invalidValues: readonly InvalidFlagValue[];
  },
  strictFlags = true,
): void {
  if (parsed.missingValueFlags.length > 0) {
    const hints = parsed.missingValueFlags.flatMap((flag) => {
      const candidate = parsed.missingValueCandidates?.[flag];
      if (!candidate) {
        return [];
      }
      const target = compiled.byName.get(flag)?.target ?? formatFlagName(flag);

      return [
        `if '${candidate}' is intended as the value, pass it as '${target}=${candidate}'`,
      ];
    });

    throw new MissingFlagValueError(
      parsed.missingValueFlags,
      hints.length > 0 ? hints : undefined,
    );
  }

  if (strictFlags) {
    const unknownTokens = parsed.unknownFlags?.length
      ? parsed.unknownFlags
      : Object.keys(parsed.unknown);
    if (unknownTokens.length > 0) {
      throw new UnknownFlagError(
        unknownTokens,
        buildUnknownFlagHints(unknownTokens, knownFlagNames),
      );
    }
  }

  const firstInvalid = parsed.invalidValues[0];
  if (firstInvalid) {
    const target =
      compiled.byName.get(firstInvalid.flag)?.target ??
      formatFlagName(firstInvalid.flag);

    throw new ValidationError(target, firstInvalid.value, [
      { message: firstInvalid.message },
    ]);
  }
}

export function validateMissingRequiredFlags(
  compiled: CompiledFlags,
  missingRequired: readonly string[],
): void {
  if (missingRequired.length === 0) {
    return;
  }
  const hints = missingRequired.flatMap((name) => {
    const entry = compiled.byName.get(name);

    return entry?.env ? [`provide '${entry.target}' or set ${entry.env}`] : [];
  });

  throw new MissingRequiredFlagError(
    missingRequired,
    hints.length > 0 ? hints : undefined,
  );
}
