import { serializeArgs } from "./args";
import type { CommandNode } from "./command-tree";
import { getCommandFlags, resolveCommandNode } from "./command-tree";
import {
  ClercError,
  InvalidSchemaError,
  UnknownFlagError,
  ValidationError,
} from "./errors";
import { flagToArgvSpec } from "./flags";
import type { FlagKind } from "./schema";
import type { CliModel, InvokeInput } from "./types";
import { camelCase, formatFlagName, kebabCase } from "./utils";

export const DOUBLE_DASH = "--";
export const IMPLICIT_FLAG_VALUE = Symbol("clerc.implicitFlagValue");
export const INVALID_BOOL_MSG = "expected a boolean ('true' or 'false')";
export const INVALID_COUNTER_MSG = "expected a non-negative integer or boolean";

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

export interface ArgvParser {
  readonly parse: (args: readonly string[]) => ArgvParseResult;
  readonly scan: (
    args: readonly string[],
    onPositional: ScanCallback,
    startIndex?: number,
  ) => ScanResult;
  readonly format: (input?: ArgvFormatInput) => string[];
}

interface CompiledFlag {
  readonly key: string;
  readonly kind: FlagKind;
  readonly negatable: boolean;
  readonly optionalValue: boolean;
}

interface LookupTables {
  readonly byKey: ReadonlyMap<string, CompiledFlag>;
  readonly byName: Record<string, CompiledFlag>;
  readonly byShortCode: (CompiledFlag | undefined)[] | undefined;
  readonly byShortExtra: Record<string, CompiledFlag> | undefined;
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

export function parseBooleanLiteral(raw: string): boolean | undefined {
  if (raw === "true" || raw === "1") {
    return true;
  }
  if (raw === "false" || raw === "0") {
    return false;
  }
  const lower = raw.toLowerCase();

  return lower === "true" ? true : lower === "false" ? false : undefined;
}

export function parseCounterLiteral(raw: string): number | boolean | undefined {
  const trimmed = raw.trim();
  if (trimmed !== "") {
    const num = Number(trimmed);
    if (Number.isInteger(num) && num >= 0) {
      return num;
    }
  }

  return parseBooleanLiteral(trimmed);
}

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
  primaryLabel: string,
): void {
  registerAlias(table, name, entry, primaryLabel);
  const camel = camelCase(name);
  if (camel !== name) {
    registerAlias(table, camel, entry, "alias");
  }
  const kebab = kebabCase(name);
  if (kebab !== name) {
    registerAlias(table, kebab, entry, "alias");
  }
}

function buildLookupTables(specs: Iterable<ArgvFlagSpec>): LookupTables {
  const byKey = new Map<string, CompiledFlag>();
  const byName: Record<string, CompiledFlag> = Object.create(null);
  let byShortCode: (CompiledFlag | undefined)[] | undefined;
  let byShortExtra: Record<string, CompiledFlag> | undefined;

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

    byKey.set(key, entry);
    registerNameVariants(byName, key, entry, "name");

    if (spec.aliases) {
      for (const alias of spec.aliases) {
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
        registerNameVariants(byName, alias, entry, "alias");
      }
    }

    if (short !== undefined) {
      const code = short.charCodeAt(0);
      if (code < 128) {
        // eslint-disable-next-line unicorn/no-new-array -- Fixed-size ASCII lookup table avoids Array.from iterator overhead
        byShortCode ??= new Array<CompiledFlag | undefined>(128);
        const existing = byShortCode[code];
        if (existing && existing.key !== key) {
          throw new InvalidSchemaError(
            `Flag "${key}" short alias "${short}" conflicts with flag "${existing.key}".`,
          );
        }
        byShortCode[code] = entry;
      } else {
        byShortExtra ??= Object.create(null);
        registerAlias(byShortExtra!, short, entry, "short alias");
      }
    }
  }

  return { byKey, byName, byShortCode, byShortExtra };
}

export function createArgvParser(
  specs: Iterable<ArgvFlagSpec>,
  options: ArgvParserOptions = {},
): ArgvParser {
  const { stopParsing, scanIgnore } = options;
  const stopAtFirstPositional = stopParsing === "first-positional";
  const stopAtUnknownFlag = stopParsing === "unknown-flag";
  const stopPredicate =
    typeof stopParsing === "function" ? stopParsing : undefined;
  const scanSkip = scanIgnore?.length ? new Set(scanIgnore) : undefined;
  const { byKey, byName, byShortCode, byShortExtra } = buildLookupTables(specs);

  const lookupShort = (ch: string, code: number): CompiledFlag | undefined =>
    code < 128 ? byShortCode?.[code] : byShortExtra?.[ch];

  const isShortStart = (code: number, ch: string): boolean =>
    isLetter(code) || lookupShort(ch, code) !== undefined;

  function isKnownShortToken(token: string): boolean {
    for (let j = 1; j < token.length; j++) {
      const flag = lookupShort(token[j], token.charCodeAt(j));
      if (flag === undefined) {
        return false;
      }
      if (
        isValueKind(flag.kind) ||
        (j + 1 < token.length && token.charCodeAt(j + 1) === CHAR_EQ)
      ) {
        return true;
      }
    }

    return true;
  }

  function resolveLongFlag(
    name: string,
  ): { readonly flag: CompiledFlag; readonly negated: boolean } | undefined {
    const direct = byName[name];
    if (direct) {
      return { flag: direct, negated: false };
    }
    if (hasNoPrefix(name)) {
      const candidate = byName[name.slice(3)];
      if (candidate?.negatable) {
        return { flag: candidate, negated: true };
      }
    }

    return undefined;
  }

  function canConsumeNext(args: readonly string[], nextIndex: number): boolean {
    if (nextIndex >= args.length) {
      return false;
    }
    const next = args[nextIndex];
    const c1 = dashPrefixChar(next);

    return c1 === 0 || (c1 !== CHAR_DASH && !isShortStart(c1, next[1]));
  }

  function parse(args: readonly string[]): ArgvParseResult {
    const flags: FlagValues = Object.create(null);
    const provided: string[] = [];
    const positionals: string[] = [];
    const unknown: Record<string, RawInputType> = Object.create(null);
    const unknownFlags: string[] = [];
    const missingValueFlags: string[] = [];
    const missingValueCandidates: Record<string, string> = Object.create(null);
    const invalidValues: InvalidFlagValue[] = [];
    let doubleDash: readonly string[] = [];
    let hasDoubleDash = false;
    let stoppedEarly = false;
    let trailingMissingValueFlag: string | undefined;

    const shouldStop = (
      kind: StopParsingTokenKind,
      raw: string,
      index: number,
    ): boolean =>
      Boolean(
        stopPredicate?.({
          kind,
          raw,
          index,
          positionalCount: positionals.length,
        }),
      );

    function stopAt(index: number): void {
      stoppedEarly = true;
      positionals.push(...args.slice(index));
    }

    function setFlag(key: string, val: FlagValues[string]): void {
      if (flags[key] === undefined) {
        provided.push(key);
      }
      flags[key] = val;
    }

    function applyBooleanOrCounter(
      key: string,
      kind: "boolean" | "counter",
      negated: boolean,
      rawValue: string | undefined,
    ): void {
      if (kind === "boolean") {
        const parsed =
          rawValue === undefined ? true : parseBooleanLiteral(rawValue);
        if (parsed === undefined) {
          invalidValues.push({
            flag: key,
            value: rawValue!,
            message: INVALID_BOOL_MSG,
          });
        } else {
          setFlag(key, negated ? !parsed : parsed);
        }

        return;
      }

      if (rawValue === undefined) {
        setFlag(key, ((flags[key] as number | undefined) ?? 0) + 1);

        return;
      }

      const parsed = parseCounterLiteral(rawValue);
      if (parsed === undefined) {
        invalidValues.push({
          flag: key,
          value: rawValue,
          message: INVALID_COUNTER_MSG,
        });
      } else if (typeof parsed === "number") {
        setFlag(key, parsed);
      } else if (parsed) {
        setFlag(key, ((flags[key] as number | undefined) ?? 0) + 1);
      } else {
        setFlag(key, 0);
      }
    }

    function assignValue(
      key: string,
      kind: "single" | "array",
      val: string | undefined,
      nextIndex: number,
    ): void {
      if (val === undefined) {
        if (!missingValueFlags.includes(key)) {
          missingValueFlags.push(key);
        }
        if (nextIndex >= args.length) {
          trailingMissingValueFlag = key;
        } else if (args[nextIndex] !== DOUBLE_DASH) {
          missingValueCandidates[key] ??= args[nextIndex];
        }
      } else if (kind === "array") {
        const prev = flags[key] as string[] | undefined;
        if (prev === undefined) {
          setFlag(key, [val]);
        } else {
          prev.push(val);
        }
      } else {
        setFlag(key, val);
      }
    }

    for (let i = 0; i < args.length; i++) {
      const current = args[i];
      const curLen = current.length;
      const c1 = dashPrefixChar(current);

      if (c1 !== 0) {
        if (c1 === CHAR_DASH && curLen === 2) {
          hasDoubleDash = true;
          doubleDash = args.slice(i + 1);

          break;
        }

        if (c1 === CHAR_DASH) {
          const eq = current.indexOf("=", 2);
          const name = eq === -1 ? current.slice(2) : current.slice(2, eq);
          const resolved = resolveLongFlag(name);

          if (!resolved) {
            if (stopAtUnknownFlag || shouldStop("unknown-flag", current, i)) {
              stopAt(i);

              break;
            }
            const rawFlag =
              eq === -1 || name.length === 0 ? current : current.slice(0, eq);
            if (!unknownFlags.includes(rawFlag)) {
              unknownFlags.push(rawFlag);
            }
            unknown[camelCase(name)] = eq === -1 ? true : current.slice(eq + 1);

            continue;
          }

          if (shouldStop("known-flag", current, i)) {
            stopAt(i);

            break;
          }

          const {
            flag: { key, kind, optionalValue },
            negated,
          } = resolved;

          if (kind === "boolean" || kind === "counter") {
            applyBooleanOrCounter(
              key,
              kind,
              negated,
              eq === -1 ? undefined : current.slice(eq + 1),
            );
          } else if (eq === -1 && optionalValue) {
            setFlag(key, IMPLICIT_FLAG_VALUE);
          } else {
            const nextIndex = i + 1;
            const val =
              eq === -1
                ? canConsumeNext(args, nextIndex)
                  ? args[++i]
                  : undefined
                : current.slice(eq + 1);
            assignValue(key, kind, val, nextIndex);
          }

          continue;
        }

        if (isShortStart(c1, current[1])) {
          const known = isKnownShortToken(current);
          if (
            (!known && stopAtUnknownFlag) ||
            shouldStop(known ? "known-flag" : "unknown-flag", current, i)
          ) {
            stopAt(i);

            break;
          }
          if (!known) {
            const eq = current.indexOf("=", 1);
            const rawFlag = eq === -1 ? current : current.slice(0, eq);
            if (!unknownFlags.includes(rawFlag)) {
              unknownFlags.push(rawFlag);
            }
            unknown[rawFlag.slice(1)] =
              eq === -1 ? true : current.slice(eq + 1);

            continue;
          }

          for (let j = 1; j < curLen; j++) {
            const flag = lookupShort(current[j], current.charCodeAt(j));
            if (flag === undefined) {
              break;
            }

            const { key, kind, optionalValue } = flag;
            if (kind === "boolean" || kind === "counter") {
              if (j + 1 < curLen && current.charCodeAt(j + 1) === CHAR_EQ) {
                applyBooleanOrCounter(key, kind, false, current.slice(j + 2));

                break;
              }
              applyBooleanOrCounter(key, kind, false, undefined);
            } else {
              if (j + 1 >= curLen && optionalValue) {
                setFlag(key, IMPLICIT_FLAG_VALUE);

                break;
              }
              const nextIndex = i + 1;
              const val =
                j + 1 < curLen
                  ? current.slice(
                      current.charCodeAt(j + 1) === CHAR_EQ ? j + 2 : j + 1,
                    )
                  : canConsumeNext(args, nextIndex)
                    ? args[++i]
                    : undefined;
              assignValue(key, kind, val, nextIndex);

              break;
            }
          }

          continue;
        }
      }

      if (stopAtFirstPositional || shouldStop("positional", current, i)) {
        stopAt(i);

        break;
      }
      positionals.push(current);
    }

    return {
      positionals,
      doubleDash,
      hasDoubleDash,
      stoppedEarly,
      flags,
      unknown,
      unknownFlags,
      provided,
      missingValueFlags,
      missingValueCandidates,
      trailingMissingValueFlag,
      invalidValues,
    };
  }

  function scan(
    args: readonly string[],
    onPositional: ScanCallback,
    startIndex = 0,
  ): ScanResult {
    let i = startIndex;

    while (i < args.length) {
      const current = args[i];
      const curLen = current.length;
      const c1 = dashPrefixChar(current);

      if (c1 !== 0) {
        if (c1 === CHAR_DASH && curLen === 2) {
          return { stoppedAt: i };
        }

        if (c1 === CHAR_DASH) {
          const eq = current.indexOf("=", 2);
          const name = eq === -1 ? current.slice(2) : current.slice(2, eq);
          const resolved = resolveLongFlag(name);
          if (!resolved || scanSkip?.has(resolved.flag.key)) {
            return { stoppedAt: i };
          }

          i++;
          if (
            eq === -1 &&
            isValueKind(resolved.flag.kind) &&
            !resolved.flag.optionalValue &&
            canConsumeNext(args, i)
          ) {
            i++;
          }

          continue;
        }

        if (isShortStart(c1, current[1])) {
          let takesNext = false;
          for (let j = 1; j < curLen; j++) {
            const flag = lookupShort(current[j], current.charCodeAt(j));
            if (flag === undefined || scanSkip?.has(flag.key)) {
              return { stoppedAt: i };
            }
            if (isValueKind(flag.kind)) {
              takesNext = j === curLen - 1 && !flag.optionalValue;

              break;
            }
            if (j + 1 < curLen && current.charCodeAt(j + 1) === CHAR_EQ) {
              break;
            }
          }

          i++;
          if (takesNext && canConsumeNext(args, i)) {
            i++;
          }

          continue;
        }
      }

      if (!onPositional(current, i)) {
        return { stoppedAt: i };
      }
      i++;
    }

    return { stoppedAt: i };
  }

  function format(input: ArgvFormatInput = {}): string[] {
    const tokens: string[] = [];

    if (input.flags) {
      const unknownKeys = Object.keys(input.flags).filter(
        (key) => input.flags![key] !== undefined && !byKey.has(key),
      );
      if (unknownKeys.length > 0) {
        throw new UnknownFlagError(unknownKeys);
      }

      for (const spec of byKey.values()) {
        const value = Object.hasOwn(input.flags, spec.key)
          ? input.flags[spec.key]
          : undefined;
        if (value === undefined) {
          continue;
        }

        const flagName = formatFlagName(spec.key);
        if (spec.kind === "boolean") {
          if (typeof value !== "boolean") {
            throw new ValidationError(flagName, value, [
              { message: INVALID_BOOL_MSG },
            ]);
          }
          tokens.push(value ? flagName : `${flagName}=false`);
        } else if (spec.kind === "counter") {
          if (
            typeof value !== "number" ||
            !Number.isInteger(value) ||
            value < 0
          ) {
            throw new ValidationError(flagName, value, [
              { message: INVALID_COUNTER_MSG },
            ]);
          }
          tokens.push(`${flagName}=${value}`);
        } else if (spec.kind === "array") {
          if (!Array.isArray(value)) {
            throw new ValidationError(flagName, value, [
              { message: "expected an array" },
            ]);
          }
          for (const item of value) {
            tokens.push(`${flagName}=${String(item)}`);
          }
        } else if (value === IMPLICIT_FLAG_VALUE) {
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

    const check = parse(tokens);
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
  }

  return { parse, scan, format };
}

export function formatCommandArgv(
  node: CommandNode,
  parser: ArgvParser,
  input: InvokeInput,
): string[] {
  const { main, after, mainOwners } = serializeArgs(node.args, input.args);
  const rawDoubleDash = input.doubleDash ?? [];
  if (after.length > 0 && rawDoubleDash.length > 0) {
    throw new ClercError(
      'cannot specify both post-"--" arguments and "doubleDash"',
      { code: "ERR_VALIDATION" },
    );
  }

  const doubleDash = after.length > 0 ? after : rawDoubleDash;
  const hasDoubleDashSpec =
    node.args.some((arg) => arg.afterDoubleDash) ||
    Boolean(node.command?.argTokens.includes(DOUBLE_DASH));
  const flagTokens = parser.format({ flags: input.flags });
  const collides =
    main.length > 0 &&
    (node.children.has(main[0]) || node.aliasIndex.has(main[0]));

  const check = parser.parse([...flagTokens, ...main]);
  const mainUnambiguous =
    !collides &&
    sameList(check.positionals, main) &&
    (doubleDash.length === 0 || !check.stoppedEarly);

  if (mainUnambiguous) {
    return [
      ...node.fullPath,
      ...flagTokens,
      ...main,
      ...(doubleDash.length > 0 ? [DOUBLE_DASH, ...doubleDash] : []),
    ];
  }

  if (!hasDoubleDashSpec) {
    return [
      ...node.fullPath,
      ...flagTokens,
      DOUBLE_DASH,
      ...main,
      ...doubleDash,
    ];
  }

  if (collides) {
    throw new ClercError(
      `"${mainOwners[0].name}" cannot be "${main[0]}", it collides with a subcommand`,
      { code: "ERR_VALIDATION" },
    );
  }
  if (doubleDash.length > 0 && check.stoppedEarly) {
    throw new ClercError(
      'cannot format "--" arguments after stopParsing has already stopped',
      { code: "ERR_VALIDATION" },
    );
  }

  const badIdx = main.findIndex((v, i) => check.positionals[i] !== v);
  const owner = mainOwners[badIdx === -1 ? 0 : badIdx];

  throw new ClercError(
    `"${owner.name}" cannot start with "-", it would be parsed as a flag`,
    { code: "ERR_VALIDATION" },
  );
}

export function toArgv(model: CliModel, input: InvokeInput): string[] {
  const node = resolveCommandNode(model.tree, input.commandPath);
  const parser = createArgvParser(
    getCommandFlags(model, node, { includeBuiltins: true }).map(flagToArgvSpec),
    { stopParsing: node.command?.stopParsing },
  );

  return formatCommandArgv(node, parser, input);
}
