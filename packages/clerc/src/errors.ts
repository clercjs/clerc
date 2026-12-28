import { formatFlagName, joinList, plural, safeStringify } from "./utils";

const ERROR_CODE_META = {
  ERR_UNKNOWN_COMMAND: { exitCode: 2, showUsage: false },
  ERR_NO_COMMAND: { exitCode: 2, showUsage: false },
  ERR_MISSING_FLAG: { exitCode: 2, showUsage: true },
  ERR_MISSING_FLAG_VALUE: { exitCode: 2, showUsage: true },
  ERR_MISSING_ARGUMENT: { exitCode: 2, showUsage: true },
  ERR_UNEXPECTED_ARGUMENT: { exitCode: 2, showUsage: true },
  ERR_UNKNOWN_FLAG: { exitCode: 2, showUsage: false },
  ERR_VALIDATION: { exitCode: 2, showUsage: false },
  ERR_CONSTRAINT: { exitCode: 2, showUsage: true },
  ERR_INVALID_SCHEMA: { exitCode: 1, showUsage: false },
} as const;

export type BuiltinErrorCode = keyof typeof ERROR_CODE_META;

export type ClercErrorCode = BuiltinErrorCode | (string & {});

const getErrorCodeMeta = (code: ClercErrorCode) =>
  Object.hasOwn(ERROR_CODE_META, code)
    ? ERROR_CODE_META[code as BuiltinErrorCode]
    : undefined;

export const shouldAttachUsage = (code: ClercErrorCode): boolean =>
  Boolean(getErrorCodeMeta(code)?.showUsage);

export interface ValidationIssue {
  readonly message: string;
  readonly path?: readonly unknown[];
}

export interface ClercErrorOptions extends ErrorOptions {
  readonly code?: ClercErrorCode;
  readonly exitCode?: number;
  readonly detail?: string;
  readonly hints?: readonly string[];
  readonly usage?: string;
}

export class ClercError extends Error {
  public readonly code: ClercErrorCode;
  public readonly exitCode: number;
  public detail?: string;
  public readonly hints: string[];
  public usage?: string;

  constructor(message: string, options: ClercErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code ?? "ERR_CLI";
    this.exitCode =
      options.exitCode ?? getErrorCodeMeta(this.code)?.exitCode ?? 1;
    this.detail = options.detail;
    this.hints = options.hints ? [...options.hints] : [];
    this.usage = options.usage;
  }

  public addHint(hint: string): this {
    this.hints.push(hint);

    return this;
  }
}

export class ExitSignal extends Error {
  public readonly exitCode: number;

  constructor(exitCode = 1) {
    super(`Process exited with code ${exitCode}`);
    this.name = "ExitSignal";
    this.exitCode = exitCode;
  }
}

export class UnknownCommandError extends ClercError {
  public readonly commandName: string;
  public readonly parentPath: readonly string[];

  constructor(
    commandName: string,
    parentPath: readonly string[] = [],
    message = `unknown command '${commandName}'`,
  ) {
    super(message, { code: "ERR_UNKNOWN_COMMAND" });
    this.commandName = commandName;
    this.parentPath = parentPath;
  }
}

export class NoCommandError extends ClercError {
  constructor(message = "no command specified") {
    super(message, { code: "ERR_NO_COMMAND" });
  }
}

export class MissingRequiredFlagError extends ClercError {
  public readonly flags: readonly string[];

  constructor(flags: readonly string[], hints?: readonly string[]) {
    const formatted = flags.map((flag) => `'${formatFlagName(flag)}'`);
    super(
      `missing required ${plural(flags.length, "option")}: ${formatted.join(", ")}`,
      { code: "ERR_MISSING_FLAG", hints },
    );
    this.flags = flags;
  }
}

export class MissingFlagValueError extends ClercError {
  public readonly flags: readonly string[];

  constructor(flags: readonly string[], hints?: readonly string[]) {
    const formatted = flags.map((flag) => `'${formatFlagName(flag)}'`);
    super(
      flags.length > 1
        ? `options ${joinList(formatted)} require a value`
        : `option ${formatted[0]} requires a value`,
      { code: "ERR_MISSING_FLAG_VALUE", hints },
    );
    this.flags = flags;
  }
}

export class UnexpectedArgumentError extends ClercError {
  public readonly args: readonly string[];

  constructor(args: readonly string[]) {
    const formatted = args.map((arg) => `'${arg}'`);
    super(
      `unexpected ${plural(args.length, "argument")}: ${joinList(formatted)}`,
      { code: "ERR_UNEXPECTED_ARGUMENT" },
    );
    this.args = args;
  }
}

export class MissingRequiredArgumentError extends ClercError {
  public readonly argument: string;
  public readonly isVariadic: boolean;

  constructor(argument: string, isVariadic = false, hints?: readonly string[]) {
    super(
      `missing required ${isVariadic ? "variadic " : ""}argument '<${argument}${isVariadic ? "..." : ""}>'`,
      { code: "ERR_MISSING_ARGUMENT", hints },
    );
    this.argument = argument;
    this.isVariadic = isVariadic;
  }
}

export class UnknownFlagError extends ClercError {
  public readonly flags: readonly string[];

  constructor(flags: readonly string[], hints?: readonly string[]) {
    const formatted = flags.map((flag) =>
      flag.startsWith("-") ? `'${flag}'` : `'${formatFlagName(flag)}'`,
    );
    super(
      `unexpected ${plural(flags.length, "option")}: ${joinList(formatted)}`,
      { code: "ERR_UNKNOWN_FLAG", hints },
    );
    this.flags = flags;
  }
}

export class ValidationError extends ClercError {
  public readonly target: string;
  public readonly value: unknown;
  public readonly issues: readonly ValidationIssue[];

  constructor(
    target: string,
    value: unknown,
    issues: readonly ValidationIssue[],
    cause?: unknown,
  ) {
    const formattedValue =
      typeof value === "string" ? `'${value}'` : safeStringify(value);
    const detail = issues.map((issue) => issue.message).join("\n");
    super(`invalid value ${formattedValue} for '${target}'`, {
      code: "ERR_VALIDATION",
      detail,
      cause,
    });
    this.target = target;
    this.value = value;
    this.issues = issues;
  }
}

export interface ConstraintErrorOptions extends ErrorOptions {
  readonly detail?: string;
  readonly hints?: readonly string[];
  readonly exitCode?: number;
}

export class ConstraintError extends ClercError {
  constructor(message: string, options?: ConstraintErrorOptions) {
    super(message, {
      code: "ERR_CONSTRAINT",
      exitCode: options?.exitCode,
      detail: options?.detail,
      hints: options?.hints,
      cause: options?.cause,
    });
  }
}

export class InvalidSchemaError extends ClercError {
  constructor(message: string) {
    super(`Invalid schema: ${message}`, { code: "ERR_INVALID_SCHEMA" });
  }
}
