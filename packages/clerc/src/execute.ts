import { createTerminal } from "@clerc/terminal";
import type { ThemeStyleMap } from "@clerc/theme";
import { createTheme } from "@clerc/theme";
import type { LoggerOptions } from "@clerc/ui";
import { createLogger } from "@clerc/ui";

import type { ArgResolutionState } from "./args";
import {
  applyResolvedArgs,
  finalizeCompiledArgs,
  resolveExplicitArgs,
  resolveStructuredArgs,
  validateArgValue,
} from "./args";
import { validateChecks } from "./check";
import type { Cli } from "./cli";
import type { Command } from "./command";
import type { CommandMatch, CommandNode } from "./command-tree";
import { resolveCommandNode } from "./command-tree";
import type {
  CompileCliInput,
  CompiledCli,
  CompiledNodeRuntime,
} from "./compile";
import { compileCli, formatCliVersion } from "./compile";
import { enrichCommandError, formatDiagnostic } from "./diagnostic";
import {
  ClercError,
  ExitSignal,
  NoCommandError,
  UnknownCommandError,
} from "./errors";
import type { FlagResolutionState } from "./flags";
import {
  applyResolvedFlags,
  finalizeCompiledFlags,
  resolveExplicitFlags,
  resolveStructuredFlags,
  validateFlagConstraints,
  validateFlagValue,
  validateMissingRequiredFlags,
  validateParsedFlags,
  warnFlagDeprecations,
} from "./flags";
import { formatCommandArgv } from "./format-argv";
import { renderHelp } from "./help/renderer";
import type { MiddlewareContext } from "./middleware";
import type { RawInputType } from "./parser";
import type {
  CliContext,
  CliModel,
  InvokeInput,
  RawParseContext,
  RunOptions,
  RunResult,
} from "./types";

interface MutableRunContext extends Omit<
  CliContext<any, any>,
  "commandPath" | "command" | "calledAs" | "args" | "flags" | "raw" | "state"
> {
  commandPath: readonly string[];
  command?: Command;
  calledAs?: string;
  args: Record<string, any>;
  flags: Record<string, any>;
  raw: RawParseContext;
  readonly state: Record<string, any>;
}

function resolveArgvRoute(
  argv: readonly string[],
  compiled: CompiledCli,
): CommandMatch {
  const match = compiled.tree.resolveArgv(
    argv,
    (node) =>
      compiled.runtimes.get(
        !node.command?.run && node.defaultChild ? node.defaultChild : node,
      )!.parser,
  );
  const { defaultChild } = match.node;
  if (!defaultChild?.command) {
    return match;
  }

  const runtime = compiled.runtimes.get(match.node)!;
  const dispatch = runtime.defaultDispatch;
  let routeToDefault =
    match.kind === "unknown" && Boolean(dispatch?.acceptsArgs);

  if (match.kind === "empty" || match.kind === "namespace") {
    let parentBuiltin = false;
    if (dispatch) {
      const parsed = dispatch.parser.parse(match.remainingArgv);
      parentBuiltin =
        (dispatch.allowsVersion &&
          (parsed.flags.version === true ||
            parsed.invalidValues.some((v) => v.flag === "version"))) ||
        (dispatch.allowsHelp &&
          parsed.flags.help === true &&
          !parsed.provided.some(
            (key) => key !== "help" && !runtime.userFlags.byName.has(key),
          ));
    }
    routeToDefault = !parentBuiltin;
  }

  return routeToDefault
    ? {
        kind: "matched",
        node: defaultChild,
        command: defaultChild.command,
        calledAs: defaultChild.fullPath.join(" "),
        remainingArgv: match.remainingArgv,
      }
    : match;
}

export class CliRunner implements Cli {
  readonly #input: CompileCliInput;
  readonly #strictFlags: boolean;
  readonly #theme?: Partial<ThemeStyleMap>;
  readonly #logger?: LoggerOptions;
  #compiled?: CompiledCli;

  constructor(
    input: CompileCliInput,
    strictFlags: boolean,
    theme?: Partial<ThemeStyleMap>,
    logger?: LoggerOptions,
  ) {
    this.#input = input;
    this.#strictFlags = strictFlags;
    this.#theme = theme;
    this.#logger = logger;
  }

  #compile(): CompiledCli {
    return (this.#compiled ??= compileCli(this.#input));
  }

  public readonly buildModel = (): CliModel => this.#compile().model;

  public readonly toArgv = (input: InvokeInput): string[] => {
    const compiled = this.#compile();
    const node = resolveCommandNode(compiled.tree, input.commandPath);

    return formatCommandArgv(node, compiled.runtimes.get(node)!.parser, input);
  };

  public readonly runMain = async (
    argv?: readonly string[],
    options?: RunOptions,
  ): Promise<RunResult> => {
    const result = await this.run(argv, options);
    if (!result.ok) {
      process.exitCode = result.exitCode;
    }

    return result;
  };

  public readonly run = (
    argv?: readonly string[],
    runOpts: RunOptions = {},
  ): Promise<RunResult> =>
    this.#execute(argv, runOpts, async (compiled, ctx, setRuntime) => {
      const match = resolveArgvRoute(ctx.raw.argv, compiled);
      ctx.commandPath = match.node.fullPath;
      if (match.kind === "matched") {
        ctx.command = match.command;
        ctx.calledAs = match.calledAs;
      }

      const runtime = compiled.runtimes.get(match.node)!;
      setRuntime(runtime);
      const parsed = runtime.parser.parse(match.remainingArgv);
      ctx.raw = {
        argv: ctx.raw.argv,
        unknown: parsed.unknown,
        doubleDash: parsed.doubleDash,
      };

      if (match.kind === "unknown") {
        throw new UnknownCommandError(match.commandName, match.parentPath);
      }
      if (parsed.invalidValues.length === 0) {
        if (runtime.hasBuiltinVersion && parsed.flags.version === true) {
          ctx.terminal.stdout.writeLine(formatCliVersion(ctx.model.meta));

          return { ok: true, exitCode: 0 };
        }
        if (runtime.hasBuiltinHelp && parsed.flags.help === true) {
          await ctx.help.print(match.node.fullPath);

          return { ok: true, exitCode: 0 };
        }
      }

      validateParsedFlags(
        runtime.userFlags,
        runtime.knownFlagNames,
        parsed,
        this.#strictFlags,
      );

      if (match.kind !== "matched") {
        if (this.#input.helpOptions !== false) {
          await ctx.help.print(match.node.fullPath);

          return { ok: true, exitCode: 0 };
        }

        throw match.kind === "empty"
          ? new NoCommandError()
          : new UnknownCommandError(
              match.node.fullPath.join(" "),
              match.node.fullPath,
            );
      }

      const flagState = await resolveExplicitFlags(
        runtime.userFlags,
        parsed.flags,
        parsed.provided,
        ctx.terminal.env,
      );
      ctx.flags = flagState.flags;
      const argState = await resolveExplicitArgs(
        runtime.args!,
        parsed.positionals,
        parsed.doubleDash,
        ctx.terminal.env,
      );
      ctx.args = argState.args;

      return this.#executeResolved(
        match.node,
        runtime,
        ctx,
        flagState,
        argState,
      );
    });

  public readonly invoke = (
    input: InvokeInput,
    runOpts: RunOptions = {},
  ): Promise<RunResult> =>
    this.#execute([], runOpts, async (compiled, ctx, setRuntime) => {
      const node = resolveCommandNode(compiled.tree, input.commandPath);
      const runtime = compiled.runtimes.get(node)!;
      ctx.commandPath = node.fullPath;
      setRuntime(runtime);

      if (!node.command?.run) {
        throw input.commandPath.length === 0
          ? new NoCommandError()
          : new UnknownCommandError(input.commandPath.join(" "), node.fullPath);
      }

      ctx.command = node.command;
      ctx.calledAs = node.fullPath.join(" ");
      const { state: flagState, unknown } = await resolveStructuredFlags(
        runtime.userFlags,
        runtime.knownFlagNames,
        input.flags,
        ctx.terminal.env,
        this.#strictFlags,
      );
      ctx.raw = {
        argv: ctx.raw.argv,
        unknown: unknown as Record<string, RawInputType>,
        doubleDash: input.doubleDash ? [...input.doubleDash] : [],
      };
      ctx.flags = flagState.flags;
      const argState = await resolveStructuredArgs(
        runtime.args!,
        input.args,
        ctx.terminal.env,
      );
      ctx.args = argState.args;

      return this.#executeResolved(node, runtime, ctx, flagState, argState);
    });

  #createContext(
    compiled: CompiledCli,
    argv: readonly string[] | undefined,
    runOpts: RunOptions,
  ): MutableRunContext {
    const terminal = runOpts.terminal ?? createTerminal();
    const theme = createTheme(
      terminal.color,
      this.#theme || runOpts.theme
        ? { ...this.#theme, ...runOpts.theme }
        : undefined,
    );
    const log = createLogger({
      terminal,
      theme,
      ...this.#logger,
      ...runOpts.logger,
    });
    const helpOpts = this.#input.helpOptions || undefined;
    const render = async (path?: readonly string[]): Promise<string> =>
      helpOpts?.render
        ? helpOpts.render(compiled.model, path)
        : renderHelp(compiled.model, {
            node: path
              ? compiled.model.tree.findNode(path)
              : compiled.tree.root,
            theme,
            columns: terminal.columns,
            unicode: terminal.unicode,
            header: helpOpts?.header,
            footer: helpOpts?.footer,
            sections: helpOpts?.sections,
          });
    const inherit = (next?: RunOptions): RunOptions => ({
      terminal: next?.terminal ?? terminal,
      theme: next?.theme ?? runOpts.theme,
      logger: next?.logger ?? runOpts.logger,
      throwOnError: next?.throwOnError,
    });

    return {
      model: compiled.model,
      terminal,
      log,
      help: {
        render,
        print: async (path) => {
          terminal.stdout.writeLine(await render(path));
        },
      },
      run: (nextArgv, nextOpts) => this.run(nextArgv, inherit(nextOpts)),
      invoke: (input, nextOpts) => this.invoke(input, inherit(nextOpts)),
      exit(code = 1): never {
        throw new ExitSignal(code);
      },
      commandPath: [],
      args: {},
      flags: {},
      state: {},
      raw: {
        argv: argv ?? terminal.argv,
        unknown: Object.create(null) as Record<string, RawInputType>,
        doubleDash: [],
      },
    };
  }

  async #execute(
    argv: readonly string[] | undefined,
    runOpts: RunOptions,
    body: (
      compiled: CompiledCli,
      ctx: MutableRunContext,
      setRuntime: (runtime: CompiledNodeRuntime) => void,
    ) => Promise<RunResult>,
  ): Promise<RunResult> {
    const compiled = this.#compile();
    const ctx = this.#createContext(compiled, argv, runOpts);
    let runtime = compiled.rootRuntime;
    try {
      try {
        return await body(compiled, ctx, (next) => {
          runtime = next;
        });
      } catch (error) {
        if (error instanceof ExitSignal) {
          throw error;
        }

        return await this.#handleError(error, compiled, ctx, runtime, runOpts);
      }
    } catch (error) {
      if (error instanceof ExitSignal) {
        return { ok: error.exitCode === 0, exitCode: error.exitCode };
      }

      throw error;
    }
  }

  async #executeResolved(
    node: CommandNode,
    runtime: CompiledNodeRuntime,
    ctx: MutableRunContext,
    flagState: FlagResolutionState,
    argState: ArgResolutionState,
  ): Promise<RunResult> {
    const command = ctx.command!;
    const { userFlags, middlewares, constraints, checks } = runtime;
    const compiledArgs = runtime.args!;

    for (const mw of middlewares) {
      if (!mw.resolve) {
        continue;
      }
      const { model, commandPath, terminal, log, exit, raw } = ctx;
      const patch = await mw.resolve({
        model,
        node,
        command,
        commandPath,
        terminal,
        log,
        exit,
        raw,
        flags: flagState.flags,
        args: argState.args,
        provided: { flags: flagState.provided, args: argState.provided },
        descriptors: {
          flags: userFlags.entries,
          args: compiledArgs.descriptors,
        },
        missing: {
          flags: userFlags.entries.filter(
            (e) =>
              e.required &&
              e.default === undefined &&
              !flagState.provided.has(e.name),
          ),
          args: compiledArgs.descriptors.filter(
            (a) => a.isRequired && !argState.provided.has(a.name),
          ),
        },
        validateFlag: (name, value) =>
          validateFlagValue(userFlags, name, value),
        validateArg: (name, value) =>
          validateArgValue(compiledArgs, name, value),
      });
      if (patch?.flags) {
        await applyResolvedFlags(userFlags, flagState, patch.flags);
      }
      if (patch?.args) {
        await applyResolvedArgs(compiledArgs, argState, patch.args);
      }
    }

    const { flags, missingRequired, provided } = finalizeCompiledFlags(
      userFlags,
      flagState,
    );
    ctx.flags = flags;
    validateMissingRequiredFlags(userFlags, missingRequired);
    const { args, provided: providedArgs } = finalizeCompiledArgs(
      compiledArgs,
      argState,
    );
    ctx.args = args;

    if (constraints.length > 0) {
      validateFlagConstraints(constraints, provided, userFlags.byName);
    }
    if (checks.length > 0) {
      await validateChecks(checks, {
        args,
        flags,
        provided: { flags: provided, args: providedArgs },
        terminal: ctx.terminal,
      });
    }

    const mwCtx: MiddlewareContext<any, any> = {
      ...ctx,
      command,
      calledAs: ctx.calledAs!,
    };
    async function dispatch(index: number): Promise<void> {
      const mw = middlewares[index];
      if (!mw) {
        if (command.deprecated) {
          const suffix =
            typeof command.deprecated === "string"
              ? `: ${command.deprecated}`
              : "";
          ctx.log.warn(
            `Command '${ctx.commandPath.join(" ") || ctx.model.meta.name}' is deprecated${suffix}`,
          );
        }
        warnFlagDeprecations(userFlags, provided, ctx.log.warn);
        await command.run?.(mwCtx);

        return;
      }
      if (mw.setup) {
        const added = await mw.setup(mwCtx);
        if (added && typeof added === "object") {
          Object.assign(ctx.state, added);
        }
      }
      await (mw.run
        ? mw.run(mwCtx, () => dispatch(index + 1))
        : dispatch(index + 1));
    }

    await dispatch(0);

    return { ok: true, exitCode: 0 };
  }

  async #handleError(
    error: unknown,
    compiled: CompiledCli,
    ctx: MutableRunContext,
    runtime: CompiledNodeRuntime,
    runOpts: RunOptions,
  ): Promise<RunResult> {
    enrichCommandError(error, compiled.model, ctx.commandPath);
    const exitCode = error instanceof ClercError ? error.exitCode : 1;

    for (let i = runtime.errorHandlers.length - 1; i >= 0; i--) {
      if (await runtime.errorHandlers[i](error, ctx)) {
        return { ok: false, exitCode, error };
      }
    }
    if (runOpts.throwOnError) {
      throw error;
    }

    ctx.terminal.stderr.writeLine(
      formatDiagnostic(error, {
        theme: ctx.log.theme,
        name: ctx.model.meta.name,
        commandPath: ctx.commandPath,
        verbose:
          ctx.log.level === "debug" ||
          Boolean(ctx.terminal.env.DEBUG && ctx.terminal.env.DEBUG !== "0"),
        showHelpHint: this.#input.helpOptions !== false,
      }),
    );

    return { ok: false, exitCode, error };
  }
}
