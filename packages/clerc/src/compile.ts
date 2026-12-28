import type { CompiledArgs } from "./args";
import { compileArgs, parseCommandSpec } from "./args";
import type { CheckFn, CheckInput } from "./check";
import { collectChecks } from "./check";
import type { HelpOptions } from "./cli";
import type { Command } from "./command";
import { createCommand, isSameCommand } from "./command";
import type { CommandNode, MutableCommandNode } from "./command-tree";
import { CommandTreeBuilder } from "./command-tree";
import type { CompletionContext } from "./complete";
import { InvalidSchemaError, UnknownCommandError } from "./errors";
import type {
  CompiledFlagSet,
  CompiledFlags,
  FlagConstraint,
  FlagDescriptor,
  FlagsInput,
} from "./flags";
import { compileFlagsInputs, createBuiltinFlagDescriptor } from "./flags";
import type { Middleware } from "./middleware";
import { expandMiddlewares } from "./middleware";
import type { ArgvFlagSpec, ArgvParser } from "./parser";
import { DOUBLE_DASH, createArgvParser } from "./parser";
import type { CliMeta, CliModel, ErrorHandler, GroupDefinition } from "./types";
import { formatVersion } from "./utils";

export interface DefaultDispatch {
  readonly parser: ArgvParser;
  readonly allowsVersion: boolean;
  readonly allowsHelp: boolean;
  readonly acceptsArgs: boolean;
}

export interface CompiledNodeRuntime {
  readonly userFlags: CompiledFlags;
  readonly knownFlagNames: readonly string[];
  readonly parser: ArgvParser;
  readonly defaultDispatch?: DefaultDispatch;
  readonly args?: CompiledArgs;
  readonly constraints: readonly FlagConstraint[];
  readonly checks: readonly CheckFn[];
  readonly middlewares: readonly Middleware<any, any>[];
  readonly errorHandlers: readonly ErrorHandler<any, any>[];
  readonly hasBuiltinHelp: boolean;
  readonly hasBuiltinVersion: boolean;
}

export interface CompiledCli {
  readonly model: CliModel;
  readonly tree: CommandTreeBuilder;
  readonly rootRuntime: CompiledNodeRuntime;
  readonly runtimes: ReadonlyMap<CommandNode, CompiledNodeRuntime>;
}

export interface CompileCliInput {
  readonly meta: CliMeta;
  readonly helpOptions: false | HelpOptions;
  readonly use?: readonly Middleware<any, any>[];
  readonly flags?: FlagsInput;
  readonly check?: CheckInput<any, any>;
  readonly onError?: ErrorHandler<any, any>;
  readonly rootCommand?: Command;
  readonly commands: readonly Command[];
  readonly defaultCommand?: Command;
}

interface ScopeEnv {
  readonly middlewares: readonly Middleware<any, any>[];
  readonly localMiddlewares: ReadonlySet<Middleware<any, any>>;
  readonly directFlagInputs: readonly FlagsInput[];
  readonly directChecks: readonly CheckInput<any, any>[];
  readonly errorHandlers: readonly {
    readonly handler: ErrorHandler<any, any>;
    readonly middleware?: Middleware<any, any>;
  }[];
  readonly inheritGlobalFlags: boolean;
}

export const formatCliVersion = (meta: CliMeta): string =>
  `${meta.name} ${formatVersion(meta.version)}`.trim();

const collectMwErrors = (mws: readonly Middleware<any, any>[]) =>
  mws.flatMap((m) =>
    m.onError ? [{ handler: m.onError, middleware: m }] : [],
  );

const collectMwFlags = (mws: readonly Middleware<any, any>[]): FlagsInput[] =>
  mws.map((m) => m.flags).filter((f): f is FlagsInput => Boolean(f));

const toGroupDefs = (map: ReadonlyMap<string, string>): GroupDefinition[] =>
  [...map].map(([key, title]) => ({ key, title }));

function resolveNodeBuiltins(
  isRoot: boolean,
  enableVersion: boolean,
  enableHelp: boolean,
  userFlags: CompiledFlags,
) {
  const usedNames = new Set(userFlags.knownNames);
  const usedShorts = new Set(
    userFlags.specs.map((s) => s.short).filter((s): s is string => Boolean(s)),
  );
  const descriptors: FlagDescriptor[] = [];
  const specs: ArgvFlagSpec[] = [];
  const names: string[] = [];

  function tryAdd(key: string, shortChar: string, desc: string): boolean {
    if (usedNames.has(key)) {
      return false;
    }
    const short = usedShorts.has(shortChar) ? undefined : shortChar;
    if (short) {
      usedShorts.add(short);
    }
    descriptors.push(createBuiltinFlagDescriptor(key, short, desc));
    specs.push({ key, kind: "boolean", short, negatable: false });
    names.push(key);

    return true;
  }

  return {
    descriptors,
    specs,
    names,
    hasVersion:
      isRoot && enableVersion && tryAdd("version", "V", "Show version"),
    hasHelp: enableHelp && tryAdd("help", "h", "Show help"),
  };
}

class CliCompiler {
  readonly #input: CompileCliInput;
  readonly #tree = new CommandTreeBuilder();
  readonly #envs = new Map<CommandNode, ScopeEnv>();
  readonly #runtimes = new Map<CommandNode, CompiledNodeRuntime>();
  readonly #parserSpecs = new Map<CommandNode, readonly ArgvFlagSpec[]>();
  readonly #pendingDefaults: {
    readonly parent: MutableCommandNode;
    readonly target: Command;
    readonly childNode?: MutableCommandNode;
  }[] = [];

  readonly #commandGroups = new Map<string, string>();
  readonly #flagGroups = new Map<string, string>();
  readonly #globalMwSet: ReadonlySet<Middleware<any, any>>;
  readonly #flagDepGlobalMws = new Set<Middleware<any, any>>();
  readonly #rootEnv: ScopeEnv;
  readonly #globalFlagInputs: readonly FlagsInput[];
  readonly #globalFlagSet: CompiledFlagSet;

  constructor(input: CompileCliInput) {
    this.#input = input;
    const globalMws = expandMiddlewares(input.use ?? []);
    this.#globalMwSet = new Set(globalMws);
    for (const mw of globalMws) {
      if (
        mw.flags ||
        mw.check ||
        mw.resolve ||
        mw.use?.some((dep) => this.#flagDepGlobalMws.has(dep))
      ) {
        this.#flagDepGlobalMws.add(mw);
      }
    }

    const rootErrors = input.onError ? [{ handler: input.onError }] : [];
    this.#rootEnv = {
      middlewares: globalMws,
      localMiddlewares: new Set(),
      directFlagInputs: input.flags ? [input.flags] : [],
      directChecks: input.check ? [input.check] : [],
      errorHandlers: [...rootErrors, ...collectMwErrors(globalMws)],
      inheritGlobalFlags: true,
    };

    this.#globalFlagInputs = [
      ...collectMwFlags(globalMws),
      ...this.#rootEnv.directFlagInputs,
    ];
    this.#globalFlagSet = compileFlagsInputs(this.#globalFlagInputs);
    for (const g of this.#globalFlagSet.groups) {
      this.#flagGroups.set(g.key, g.title);
    }
  }

  public compile(): CompiledCli {
    const { meta, rootCommand, commands, defaultCommand } = this.#input;
    if (rootCommand) {
      this.#tree.register(rootCommand);
    }
    this.#envs.set(this.#tree.root, this.#rootEnv);
    this.#registerChildren(
      this.#tree.root,
      commands,
      defaultCommand,
      [],
      this.#rootEnv,
    );
    this.#registerBuiltins();

    for (const node of this.#tree.walkNodes()) {
      this.#compileNode(node);
    }
    this.#resolveDefaults();

    return {
      model: {
        meta,
        tree: this.#tree,
        globalFlags: this.#globalFlagSet.flags.entries,
        groups: {
          commands: toGroupDefs(this.#commandGroups),
          flags: toGroupDefs(this.#flagGroups),
        },
      },
      tree: this.#tree,
      rootRuntime: this.#runtimes.get(this.#tree.root)!,
      runtimes: this.#runtimes,
    };
  }

  #registerChildren(
    parent: MutableCommandNode,
    commands: readonly Command[] | undefined,
    defaultCmd: Command | undefined,
    prefix: readonly string[],
    parentEnv: ScopeEnv,
  ): void {
    const childList = commands ? [...commands] : [];
    if (defaultCmd && !childList.some((c) => isSameCommand(c, defaultCmd))) {
      childList.push(defaultCmd);
    }

    let defaultNode: MutableCommandNode | undefined;
    for (const child of childList) {
      const childNode = this.#registerSubtree(child, prefix, parentEnv);
      if (isSameCommand(child, defaultCmd)) {
        defaultNode = childNode;
      }
    }
    if (defaultCmd) {
      this.#pendingDefaults.push({
        parent,
        target: defaultNode?.command ?? defaultCmd,
        childNode: defaultNode,
      });
    }
  }

  #registerSubtree(
    cmd: Command,
    prefix: readonly string[],
    parentEnv: ScopeEnv,
  ): MutableCommandNode {
    const prevMwSet = new Set(parentEnv.middlewares);
    const cmdMws = cmd.use?.length ? expandMiddlewares(cmd.use) : [];
    const middlewares =
      cmdMws.length > 0
        ? expandMiddlewares([...parentEnv.middlewares, ...cmdMws])
        : parentEnv.middlewares;
    const env: ScopeEnv = {
      middlewares,
      localMiddlewares:
        cmdMws.length > 0
          ? new Set([...parentEnv.localMiddlewares, ...cmdMws])
          : parentEnv.localMiddlewares,
      directFlagInputs: cmd.flags
        ? [...parentEnv.directFlagInputs, cmd.flags]
        : parentEnv.directFlagInputs,
      directChecks: cmd.check
        ? [...parentEnv.directChecks, cmd.check]
        : parentEnv.directChecks,
      errorHandlers: [
        ...parentEnv.errorHandlers,
        ...collectMwErrors(middlewares.filter((m) => !prevMwSet.has(m))),
        ...(cmd.onError ? [{ handler: cmd.onError }] : []),
      ],
      inheritGlobalFlags:
        cmd.inheritGlobalFlags ??
        (cmd.builtin ? false : parentEnv.inheritGlobalFlags),
    };

    const fullSegments = [
      ...prefix,
      ...(cmd.name ? cmd.name.split(/\s+/) : []),
    ];
    const fullName = fullSegments.join(" ");
    const fullSpec = [fullName, ...cmd.argTokens].filter(Boolean).join(" ");
    if (cmd.group && !this.#commandGroups.has(cmd.group)) {
      this.#commandGroups.set(cmd.group, cmd.group);
    }

    const node = this.#tree.register(
      fullName === cmd.name && fullSpec === cmd.spec
        ? cmd
        : { ...cmd, name: fullName, spec: fullSpec },
    );
    this.#envs.set(node, env);
    this.#registerChildren(node, cmd.commands, cmd.default, fullSegments, env);

    return node;
  }

  #registerBuiltins(): void {
    const { meta, helpOptions, onError } = this.#input;
    const tree = this.#tree;
    const builtinEnv: ScopeEnv = {
      middlewares: [],
      localMiddlewares: new Set(),
      directFlagInputs: [],
      directChecks: [],
      errorHandlers: onError ? [{ handler: onError }] : [],
      inheritGlobalFlags: false,
    };
    const register = (cmd: Command) => {
      this.#envs.set(tree.register(cmd), builtinEnv);
    };

    if (meta.version && !tree.findNode(["version"])) {
      register(
        createCommand(
          {
            spec: "version",
            name: "version",
            argTokens: [],
            description: "Show version",
            builtin: true,
            run: (ctx) => {
              ctx.terminal.stdout.writeLine(formatCliVersion(ctx.model.meta));
            },
          },
          "builtin:version",
        ),
      );
    }

    if (
      helpOptions !== false &&
      helpOptions.command !== false &&
      !tree.findNode(["help"])
    ) {
      const { name, argTokens } = parseCommandSpec("help [command...]");
      register(
        createCommand(
          {
            spec: "help [command...]",
            name,
            argTokens,
            description: "Show help for a command",
            builtin: true,
            args: {
              command: {
                description: "Command to inspect",
                complete({ words, model }: CompletionContext) {
                  const parent =
                    words.length > 0
                      ? model.tree.findNode(words)
                      : model.tree.root;

                  return parent
                    ? model.tree
                        .listVisibleChildren(parent)
                        .filter((c) => c.command?.complete !== false)
                        .map((c) => ({
                          value: c.name,
                          description: c.command?.description ?? "",
                        }))
                    : [];
                },
              },
            },
            examples: (m) => [
              [`$ ${m.name} help`, "Show general help"],
              [`$ ${m.name} help <command>`, "Show help for a command"],
            ],
            async run(ctx) {
              const path = ctx.args.command as string[];
              if (path.length > 0 && !ctx.model.tree.findNode(path)) {
                throw new UnknownCommandError(
                  path.join(" "),
                  tree.findDeepestParentPath(path),
                );
              }
              await ctx.help.print(path.length > 0 ? path : undefined);
            },
          },
          "builtin:help",
        ),
      );
    }
  }

  #compileNode(node: MutableCommandNode): void {
    const env = this.#envs.get(node) ?? this.#rootEnv;
    const { inheritGlobalFlags } = env;
    const effectiveMws = inheritGlobalFlags
      ? env.middlewares
      : env.middlewares.filter(
          (m) =>
            !this.#globalMwSet.has(m) ||
            env.localMiddlewares.has(m) ||
            !this.#flagDepGlobalMws.has(m),
        );
    const effectiveMwSet = new Set(effectiveMws);
    const scopedMws = effectiveMws.filter(
      (m) =>
        !this.#globalMwSet.has(m) ||
        (!inheritGlobalFlags && env.localMiddlewares.has(m)),
    );
    const localFlagInputs = [
      ...collectMwFlags(scopedMws),
      ...env.directFlagInputs.slice(this.#rootEnv.directFlagInputs.length),
    ];

    let compiledFlagSet = this.#globalFlagSet;
    let localFlags: readonly FlagDescriptor[] = [];
    let newGroups: readonly GroupDefinition[] = [];
    if (!inheritGlobalFlags) {
      compiledFlagSet = compileFlagsInputs(localFlagInputs);
      localFlags = compiledFlagSet.flags.entries;
      newGroups = compiledFlagSet.groups;
    } else if (localFlagInputs.length > 0) {
      const localOnly = compileFlagsInputs(localFlagInputs);
      newGroups = localOnly.groups;
      compiledFlagSet = compileFlagsInputs([
        ...this.#globalFlagInputs,
        ...localFlagInputs,
      ]);
      localFlags = [...localOnly.declaredNames].map((name) =>
        compiledFlagSet.flags.byName.get(name)!,
      );
    }
    for (const { key, title } of newGroups) {
      if (!this.#flagGroups.has(key)) {
        this.#flagGroups.set(key, title);
      }
    }

    const userFlags = compiledFlagSet.flags;
    const builtins = resolveNodeBuiltins(
      node.fullPath.length === 0,
      Boolean(this.#input.meta.version),
      this.#input.helpOptions !== false,
      userFlags,
    );
    const cmd = node.command;
    const args = cmd ? compileArgs(cmd.argTokens, cmd.args) : undefined;
    Object.assign(node, {
      args: args?.descriptors ?? [],
      localFlags,
      builtinFlags: builtins.descriptors,
      constraints: compiledFlagSet.constraints,
      inheritGlobalFlags,
    });

    const parserSpecs = [...userFlags.specs, ...builtins.specs];
    if (this.#pendingDefaults.length > 0) {
      this.#parserSpecs.set(node, parserSpecs);
    }
    this.#runtimes.set(node, {
      userFlags,
      knownFlagNames: [...userFlags.knownNames, ...builtins.names],
      parser: createArgvParser(parserSpecs, {
        stopParsing: cmd?.stopParsing,
        scanIgnore: builtins.hasVersion ? ["version"] : undefined,
      }),
      args,
      constraints: compiledFlagSet.constraints,
      checks: collectChecks([
        ...effectiveMws.map((m) => m.check),
        ...(inheritGlobalFlags
          ? env.directChecks
          : env.directChecks.slice(this.#rootEnv.directChecks.length)),
      ]),
      middlewares: effectiveMws,
      errorHandlers: env.errorHandlers
        .filter((e) => !e.middleware || effectiveMwSet.has(e.middleware))
        .map((e) => e.handler),
      hasBuiltinHelp: builtins.hasHelp,
      hasBuiltinVersion: builtins.hasVersion,
    });
  }

  #resolveDefaults(): void {
    for (const { parent, target, childNode } of this.#pendingDefaults) {
      const label =
        parent.fullPath.length > 0
          ? `command "${parent.fullPath.join(" ")}"`
          : "CLI";
      if (!target.name) {
        throw new InvalidSchemaError(
          `${label} default command must have a name; define run() directly on ${label} instead.`,
        );
      }
      if (!target.run) {
        throw new InvalidSchemaError(
          `default command "${target.name}" on ${label} must have a run handler.`,
        );
      }
      if (parent.command?.run) {
        throw new InvalidSchemaError(
          `cannot set default command "${target.name}" when ${label} already has a run handler.`,
        );
      }
      if (childNode?.parent !== parent) {
        throw new InvalidSchemaError(
          `default command "${target.name}" must be a direct subcommand of ${label}.`,
        );
      }
      parent.defaultChild = childNode;

      const parentRt = this.#runtimes.get(parent)!;
      const childRt = this.#runtimes.get(childNode)!;
      const childCmd = childNode.command!;
      const allowsVersion =
        parentRt.hasBuiltinVersion &&
        !childRt.userFlags.knownNames.includes("version");
      const versionSpec: ArgvFlagSpec = {
        key: "version",
        kind: "boolean",
        short: childRt.userFlags.specs.some((s) => s.short === "V")
          ? undefined
          : "V",
        negatable: false,
      };
      this.#runtimes.set(parent, {
        ...parentRt,
        defaultDispatch: {
          parser: allowsVersion
            ? createArgvParser(
                [...this.#parserSpecs.get(childNode)!, versionSpec],
                { stopParsing: childCmd.stopParsing },
              )
            : childRt.parser,
          allowsVersion,
          allowsHelp: parentRt.hasBuiltinHelp && childRt.hasBuiltinHelp,
          acceptsArgs:
            childNode.args.length > 0 ||
            childCmd.argTokens.includes(DOUBLE_DASH),
        },
      });
    }
  }
}

export const compileCli = (input: CompileCliInput): CompiledCli =>
  new CliCompiler(input).compile();
