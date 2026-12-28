import {
  ClercError,
  InvalidSchemaError,
  UnknownFlagError,
  ValidationError,
} from "./errors";
import type { FlagKind } from "./schema";
import {
  INVALID_BOOL_MSG,
  INVALID_COUNTER_MSG,
  parseBooleanLiteral,
  parseCounterLiteral,
} from "./schema";
import { camelCase, formatFlagName, kebabCase } from "./utils";

export const DOUBLE_DASH = "--";
export const IMPLICIT_FLAG_VALUE = Symbol("clerc.implicitFlagValue");

export type RawInputType = string | boolean;

export interface InvalidFlagValue {
  readonly flag: string;
  readonly value: string;
  readonly message: string;
}

export interface ArgvFlagSpec {
  readonly key: string;
  readonly kind: FlagKind;
  readonly short?: string;
  readonly aliases?: readonly string[];
  readonly negatable?: boolean;
  readonly optionalValue?: boolean;
}

export type StopParsingTokenKind = "known-flag" | "unknown-flag" | "positional";

export interface StopParsingToken {
  readonly kind: StopParsingTokenKind;
  readonly raw: string;
  readonly index: number;
  readonly positionalCount: number;
}

export type StopParsingPredicate = (token: StopParsingToken) => boolean;

export type StopParsingOption =
  "first-positional" | "unknown-flag" | StopParsingPredicate;

export interface ArgvParserOptions {
  readonly stopParsing?: StopParsingOption;
  readonly scanIgnore?: readonly string[];
}

export type FlagValues = Record<
  string,
  string | string[] | boolean | number | typeof IMPLICIT_FLAG_VALUE
>;

export interface ArgvParseResult {
  readonly positionals: readonly string[];
  readonly doubleDash: readonly string[];
  readonly hasDoubleDash: boolean;
  readonly stoppedEarly: boolean;
  readonly flags: FlagValues;
  readonly unknown: Readonly<Record<string, RawInputType>>;
  readonly unknownFlags: readonly string[];
  readonly provided: readonly string[];
  readonly missingValueFlags: readonly string[];
  readonly missingValueCandidates: Readonly<Record<string, string>>;
  readonly trailingMissingValueFlag?: string;
  readonly invalidValues: readonly InvalidFlagValue[];
}

export interface ArgvFormatInput {
  readonly flags?: Readonly<Record<string, unknown>>;
  readonly positionals?: readonly string[];
  readonly doubleDash?: readonly string[];
  readonly hasDoubleDash?: boolean;
  readonly unknown?: Readonly<Record<string, RawInputType>>;
}

export type ScanCallback = (arg: string, index: number) => boolean;

export interface ScanResult {
  readonly stoppedAt: number;
}

export interface NextPositionalResult {
  readonly token?: string;
  readonly index: number;
  readonly stoppedAt: number;
}

export interface ArgvParser {
  readonly parse: (args: readonly string[]) => ArgvParseResult;
  readonly scan: (
    args: readonly string[],
    onPositional: ScanCallback,
    startIndex?: number,
  ) => ScanResult;
  readonly nextPositional: (
    args: readonly string[],
    startIndex?: number,
  ) => NextPositionalResult;
  readonly format: (input?: ArgvFormatInput) => string[];
}

interface CompiledFlag {
  readonly key: string;
  readonly kind: FlagKind;
  readonly negatable: boolean;
  readonly optionalValue: boolean;
}

interface FlagStep {
  readonly flag: CompiledFlag;
  readonly negated?: boolean;
  readonly inlineValue?: string;
  readonly takesNext?: boolean;
  readonly implicitValue?: boolean;
}

interface ParseState {
  readonly positionals: string[];
  doubleDash: readonly string[];
  hasDoubleDash: boolean;
  stoppedEarly: boolean;
  readonly flags: FlagValues;
  readonly unknown: Record<string, RawInputType>;
  readonly unknownFlags: string[];
  readonly provided: string[];
  readonly missingValueFlags: string[];
  readonly missingValueCandidates: Record<string, string>;
  trailingMissingValueFlag?: string;
  readonly invalidValues: InvalidFlagValue[];
}

const CHAR_DASH = 45; // '-'
const CHAR_EQ = 61; // '='
const CHAR_N = 110; // 'n'
const CHAR_O = 111; // 'o'

const isLetter = (c: number): boolean =>
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

const isValueKind = (kind: FlagKind): boolean =>
  kind === "single" || kind === "array";

const hasReservedChar = (name: string): boolean =>
  name.includes(" ") || name.includes("=");

const hasNoPrefix = (name: string): boolean =>
  name.length > 3 &&
  name.charCodeAt(0) === CHAR_N &&
  name.charCodeAt(1) === CHAR_O &&
  name.charCodeAt(2) === CHAR_DASH;

const dashPrefixChar = (token: string): number =>
  token.length >= 2 && token.charCodeAt(0) === CHAR_DASH
    ? token.charCodeAt(1)
    : 0;

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function registerAlias(
  table: Record<string, CompiledFlag>,
  alias: string,
  entry: CompiledFlag,
  label: string,
): void {
  const existing = table[alias];
  if (existing && existing.key !== entry.key) {
    throw new InvalidSchemaError(
      `Flag "${entry.key}" ${label} "${alias}" conflicts with flag "${existing.key}".`,
    );
  }
  table[alias] = entry;
}

function registerNameVariants(
  table: Record<string, CompiledFlag>,
  name: string,
  entry: CompiledFlag,
  label: string,
): void {
  registerAlias(table, name, entry, label);
  const camel = camelCase(name);
  if (camel !== name) {
    registerAlias(table, camel, entry, "alias");
  }
  const kebab = kebabCase(name);
  if (kebab !== name) {
    registerAlias(table, kebab, entry, "alias");
  }
}

function setFlagValue(
  state: ParseState,
  key: string,
  val: FlagValues[string],
): void {
  if (state.flags[key] === undefined) {
    state.provided.push(key);
  }
  state.flags[key] = val;
}

function applyBooleanOrCounter(
  state: ParseState,
  key: string,
  kind: "boolean" | "counter",
  negated: boolean,
  rawValue: string | undefined,
): void {
  if (kind === "boolean") {
    const parsed =
      rawValue === undefined ? true : parseBooleanLiteral(rawValue);
    if (parsed === undefined) {
      state.invalidValues.push({
        flag: key,
        value: rawValue!,
        message: INVALID_BOOL_MSG,
      });
    } else {
      setFlagValue(state, key, negated ? !parsed : parsed);
    }

    return;
  }

  const prev = (state.flags[key] as number | undefined) ?? 0;
  if (rawValue === undefined) {
    setFlagValue(state, key, prev + 1);

    return;
  }
  const parsed = parseCounterLiteral(rawValue);
  if (parsed === undefined) {
    state.invalidValues.push({
      flag: key,
      value: rawValue,
      message: INVALID_COUNTER_MSG,
    });
  } else {
    setFlagValue(
      state,
      key,
      typeof parsed === "number" ? parsed : parsed ? prev + 1 : 0,
    );
  }
}

function formatFlagEntry(
  tokens: string[],
  spec: CompiledFlag,
  value: unknown,
): void {
  const flagName = formatFlagName(spec.key);
  switch (spec.kind) {
    case "boolean": {
      if (typeof value !== "boolean") {
        throw new ValidationError(flagName, value, [
          { message: INVALID_BOOL_MSG },
        ]);
      }
      tokens.push(value ? flagName : `${flagName}=false`);

      return;
    }
    case "counter": {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        throw new ValidationError(flagName, value, [
          { message: INVALID_COUNTER_MSG },
        ]);
      }
      tokens.push(`${flagName}=${value}`);

      return;
    }
    case "array": {
      if (!Array.isArray(value)) {
        throw new ValidationError(flagName, value, [
          { message: "expected an array" },
        ]);
      }
      for (const item of value) {
        tokens.push(`${flagName}=${String(item)}`);
      }

      return;
    }
    case "single": {
      if (value === IMPLICIT_FLAG_VALUE) {
        if (!spec.optionalValue) {
          throw new ValidationError(flagName, value, [
            { message: "option does not accept an implicit value" },
          ]);
        }
        tokens.push(flagName);
      } else {
        tokens.push(`${flagName}=${String(value)}`);
      }
    }
  }
}

class CompiledArgvParser implements ArgvParser {
  readonly #byKey = new Map<string, CompiledFlag>();
  readonly #byName: Record<string, CompiledFlag> = Object.create(null);
  readonly #byShortCode: (CompiledFlag | undefined)[] | undefined;
  readonly #byShortExtra: Record<string, CompiledFlag> | undefined;
  readonly #stopAtFirstPositional: boolean;
  readonly #stopAtUnknownFlag: boolean;
  readonly #stopPredicate?: StopParsingPredicate;
  readonly #scanSkip?: ReadonlySet<string>;

  constructor(specs: Iterable<ArgvFlagSpec>, options: ArgvParserOptions = {}) {
    const { stopParsing, scanIgnore } = options;
    this.#stopAtFirstPositional = stopParsing === "first-positional";
    this.#stopAtUnknownFlag = stopParsing === "unknown-flag";
    this.#stopPredicate =
      typeof stopParsing === "function" ? stopParsing : undefined;
    this.#scanSkip = scanIgnore?.length ? new Set(scanIgnore) : undefined;

    for (const spec of specs) {
      const { key, kind, short } = spec;
      if (key.length < 2) {
        throw new InvalidSchemaError(
          `Flag "${key}" name must be at least 2 characters long.`,
        );
      }
      if (short !== undefined && short.length !== 1) {
        throw new InvalidSchemaError(
          `Flag "${key}" short flag must be exactly 1 character long.`,
        );
      }
      if (
        hasReservedChar(key) ||
        (short !== undefined && (hasReservedChar(short) || short === "-"))
      ) {
        throw new InvalidSchemaError(
          `Flag "${key}" contains reserved characters.`,
        );
      }

      const entry: CompiledFlag = {
        key,
        kind,
        negatable: kind === "boolean" && spec.negatable !== false,
        optionalValue: kind === "single" && Boolean(spec.optionalValue),
      };
      this.#byKey.set(key, entry);
      registerNameVariants(this.#byName, key, entry, "name");

      for (const alias of spec.aliases ?? []) {
        if (alias.length < 2) {
          throw new InvalidSchemaError(
            `Flag "${key}" alias "${alias}" must be at least 2 characters long.`,
          );
        }
        if (hasReservedChar(alias)) {
          throw new InvalidSchemaError(
            `Flag "${key}" alias "${alias}" contains reserved characters.`,
          );
        }
        registerNameVariants(this.#byName, alias, entry, "alias");
      }

      if (short !== undefined) {
        const code = short.charCodeAt(0);
        if (code < 128) {
          // eslint-disable-next-line unicorn/no-new-array -- Fixed-size ASCII lookup table avoids Array.from iterator overhead
          this.#byShortCode ??= new Array<CompiledFlag | undefined>(128);
          const existing = this.#byShortCode[code];
          if (existing && existing.key !== key) {
            throw new InvalidSchemaError(
              `Flag "${key}" short alias "${short}" conflicts with flag "${existing.key}".`,
            );
          }
          this.#byShortCode[code] = entry;
        } else {
          this.#byShortExtra ??= Object.create(null);
          registerAlias(this.#byShortExtra!, short, entry, "short alias");
        }
      }
    }
  }

  #lookupShort(ch: string, code: number): CompiledFlag | undefined {
    return code < 128 ? this.#byShortCode?.[code] : this.#byShortExtra?.[ch];
  }

  #isShortStart(code: number, ch: string): boolean {
    return isLetter(code) || this.#lookupShort(ch, code) !== undefined;
  }

  #canConsumeNext(args: readonly string[], nextIndex: number): boolean {
    if (nextIndex >= args.length) {
      return false;
    }
    const next = args[nextIndex];
    const c1 = dashPrefixChar(next);

    return c1 === 0 || (c1 !== CHAR_DASH && !this.#isShortStart(c1, next[1]));
  }

  #resolveLong(name: string, inlineValue?: string): FlagStep | undefined {
    let flag = this.#byName[name];
    let negated = false;
    if (!flag && hasNoPrefix(name)) {
      const candidate = this.#byName[name.slice(3)];
      if (candidate?.negatable) {
        flag = candidate;
        negated = true;
      }
    }
    if (!flag) {
      return undefined;
    }
    const needsArg = inlineValue === undefined && isValueKind(flag.kind);

    return {
      flag,
      negated,
      inlineValue,
      takesNext: needsArg && !flag.optionalValue,
      implicitValue: needsArg && flag.optionalValue,
    };
  }

  #parseShortCluster(token: string): FlagStep[] | undefined {
    const steps: FlagStep[] = [];
    const len = token.length;

    for (let j = 1; j < len; j++) {
      const flag = this.#lookupShort(token[j], token.charCodeAt(j));
      if (flag === undefined) {
        return undefined;
      }
      const hasMore = j + 1 < len;
      if (isValueKind(flag.kind)) {
        if (hasMore) {
          const start = token.charCodeAt(j + 1) === CHAR_EQ ? j + 2 : j + 1;
          steps.push({ flag, inlineValue: token.slice(start) });
        } else {
          steps.push({
            flag,
            takesNext: !flag.optionalValue,
            implicitValue: flag.optionalValue,
          });
        }

        break;
      }
      if (hasMore && token.charCodeAt(j + 1) === CHAR_EQ) {
        steps.push({ flag, inlineValue: token.slice(j + 2) });

        break;
      }
      steps.push({ flag });
    }

    return steps;
  }

  #applyStep(
    state: ParseState,
    args: readonly string[],
    index: number,
    step: FlagStep,
  ): number {
    const { key, kind } = step.flag;
    if (kind === "boolean" || kind === "counter") {
      applyBooleanOrCounter(
        state,
        key,
        kind,
        Boolean(step.negated),
        step.inlineValue,
      );

      return index;
    }
    if (step.implicitValue) {
      setFlagValue(state, key, IMPLICIT_FLAG_VALUE);

      return index;
    }

    const nextIndex = index + 1;
    let val = step.inlineValue;
    if (step.takesNext && this.#canConsumeNext(args, nextIndex)) {
      val = args[nextIndex];
      index = nextIndex;
    }

    if (val === undefined) {
      if (!state.missingValueFlags.includes(key)) {
        state.missingValueFlags.push(key);
      }
      if (nextIndex >= args.length) {
        state.trailingMissingValueFlag = key;
      } else if (args[nextIndex] !== DOUBLE_DASH) {
        state.missingValueCandidates[key] ??= args[nextIndex];
      }

      return index;
    }

    if (kind === "array") {
      const prev = state.flags[key] as string[] | undefined;
      if (prev === undefined) {
        setFlagValue(state, key, [val]);
      } else {
        prev.push(val);
      }
    } else {
      setFlagValue(state, key, val);
    }

    return index;
  }

  #skipFlags(
    args: readonly string[],
    startIndex: number,
  ): { readonly index: number; readonly isPositional: boolean } {
    let i = startIndex;
    while (i < args.length) {
      const current = args[i];
      const c1 = dashPrefixChar(current);
      if (c1 === CHAR_DASH && current.length === 2) {
        return { index: i, isPositional: false };
      }
      if (c1 === CHAR_DASH) {
        const eq = current.indexOf("=", 2);
        const step = this.#resolveLong(
          eq === -1 ? current.slice(2) : current.slice(2, eq),
          eq === -1 ? undefined : current.slice(eq + 1),
        );
        if (!step || this.#scanSkip?.has(step.flag.key)) {
          return { index: i, isPositional: false };
        }
        i++;
        if (step.takesNext && this.#canConsumeNext(args, i)) {
          i++;
        }

        continue;
      }
      if (c1 !== 0 && this.#isShortStart(c1, current[1])) {
        const steps = this.#parseShortCluster(current);
        if (!steps || steps.some((s) => this.#scanSkip?.has(s.flag.key))) {
          return { index: i, isPositional: false };
        }
        i++;
        if (steps.at(-1)?.takesNext && this.#canConsumeNext(args, i)) {
          i++;
        }

        continue;
      }

      return { index: i, isPositional: true };
    }

    return { index: i, isPositional: false };
  }

  public readonly parse = (args: readonly string[]): ArgvParseResult => {
    const state: ParseState = {
      positionals: [],
      doubleDash: [],
      hasDoubleDash: false,
      stoppedEarly: false,
      flags: Object.create(null),
      unknown: Object.create(null),
      unknownFlags: [],
      provided: [],
      missingValueFlags: [],
      missingValueCandidates: Object.create(null),
      invalidValues: [],
    };
    const shouldStop = (
      kind: StopParsingTokenKind,
      raw: string,
      index: number,
    ): boolean =>
      Boolean(
        this.#stopPredicate?.({
          kind,
          raw,
          index,
          positionalCount: state.positionals.length,
        }),
      );
    const stopAt = (index: number): void => {
      state.stoppedEarly = true;
      state.positionals.push(...args.slice(index));
    };
    const recordUnknown = (
      rawFlag: string,
      key: string,
      value: string | undefined,
    ): void => {
      if (!state.unknownFlags.includes(rawFlag)) {
        state.unknownFlags.push(rawFlag);
      }
      state.unknown[key] = value ?? true;
    };

    for (let i = 0; i < args.length; i++) {
      const current = args[i];
      const c1 = dashPrefixChar(current);

      if (c1 === CHAR_DASH && current.length === 2) {
        state.hasDoubleDash = true;
        state.doubleDash = args.slice(i + 1);

        break;
      }

      if (c1 === CHAR_DASH) {
        const eq = current.indexOf("=", 2);
        const name = eq === -1 ? current.slice(2) : current.slice(2, eq);
        const inlineValue = eq === -1 ? undefined : current.slice(eq + 1);
        const step = this.#resolveLong(name, inlineValue);
        if (!step) {
          if (
            this.#stopAtUnknownFlag ||
            shouldStop("unknown-flag", current, i)
          ) {
            stopAt(i);

            break;
          }
          const rawFlag =
            eq === -1 || name.length === 0 ? current : current.slice(0, eq);
          recordUnknown(rawFlag, camelCase(name), inlineValue);

          continue;
        }
        if (shouldStop("known-flag", current, i)) {
          stopAt(i);

          break;
        }
        i = this.#applyStep(state, args, i, step);

        continue;
      }

      if (c1 !== 0 && this.#isShortStart(c1, current[1])) {
        const steps = this.#parseShortCluster(current);
        const known = steps !== undefined;
        if (
          (!known && this.#stopAtUnknownFlag) ||
          shouldStop(known ? "known-flag" : "unknown-flag", current, i)
        ) {
          stopAt(i);

          break;
        }
        if (!known) {
          const eq = current.indexOf("=", 1);
          const rawFlag = eq === -1 ? current : current.slice(0, eq);
          recordUnknown(
            rawFlag,
            rawFlag.slice(1),
            eq === -1 ? undefined : current.slice(eq + 1),
          );

          continue;
        }
        for (const step of steps) {
          i = this.#applyStep(state, args, i, step);
        }

        continue;
      }

      if (this.#stopAtFirstPositional || shouldStop("positional", current, i)) {
        stopAt(i);

        break;
      }
      state.positionals.push(current);
    }

    return state;
  };

  public readonly nextPositional = (
    args: readonly string[],
    startIndex = 0,
  ): NextPositionalResult => {
    const { index, isPositional } = this.#skipFlags(args, startIndex);

    return isPositional
      ? { token: args[index], index, stoppedAt: index }
      : { index: -1, stoppedAt: index };
  };

  public readonly scan = (
    args: readonly string[],
    onPositional: ScanCallback,
    startIndex = 0,
  ): ScanResult => {
    let i = startIndex;
    while (i < args.length) {
      const { index, isPositional } = this.#skipFlags(args, i);
      if (!isPositional || !onPositional(args[index], index)) {
        return { stoppedAt: index };
      }
      i = index + 1;
    }

    return { stoppedAt: i };
  };

  public readonly format = (input: ArgvFormatInput = {}): string[] => {
    const tokens: string[] = [];

    if (input.flags) {
      const unknownKeys = Object.keys(input.flags).filter(
        (key) => input.flags![key] !== undefined && !this.#byKey.has(key),
      );
      if (unknownKeys.length > 0) {
        throw new UnknownFlagError(unknownKeys);
      }
      for (const spec of this.#byKey.values()) {
        const value = Object.hasOwn(input.flags, spec.key)
          ? input.flags[spec.key]
          : undefined;
        if (value !== undefined) {
          formatFlagEntry(tokens, spec, value);
        }
      }
    }

    const unknownEntries = Object.entries(input.unknown ?? {}).filter(
      ([, value]) => value !== undefined,
    );
    for (const [key, value] of unknownEntries) {
      const prefix = formatFlagName(key);
      tokens.push(value === true ? prefix : `${prefix}=${String(value)}`);
    }

    const positionals = input.positionals ?? [];
    const doubleDash = input.doubleDash ?? [];
    const hasDoubleDash = input.hasDoubleDash ?? doubleDash.length > 0;
    tokens.push(...positionals);
    if (hasDoubleDash) {
      tokens.push(DOUBLE_DASH, ...doubleDash);
    }

    const check = this.parse(tokens);
    if (
      !sameList(check.positionals, positionals) ||
      check.hasDoubleDash !== hasDoubleDash ||
      !sameList(check.doubleDash, doubleDash)
    ) {
      throw new ClercError(
        'cannot format arguments into an unambiguous argv (check leading "-" positionals, "--", or stopParsing)',
        { code: "ERR_VALIDATION" },
      );
    }
    if (
      Object.keys(check.unknown).length !== unknownEntries.length ||
      unknownEntries.some(([key, value]) => {
        const parsedKey = key.length === 1 ? key : camelCase(key);

        return check.unknown[parsedKey] !== (value === false ? "false" : value);
      })
    ) {
      throw new ClercError(
        "cannot format unknown flags into an unambiguous argv",
        { code: "ERR_VALIDATION" },
      );
    }

    return tokens;
  };
}

export const createArgvParser = (
  specs: Iterable<ArgvFlagSpec>,
  options?: ArgvParserOptions,
): ArgvParser => new CompiledArgvParser(specs, options);
