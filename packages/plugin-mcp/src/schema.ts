import type {
  ArgDescriptor,
  CliModel,
  Command,
  CommandNode,
  FlagConstraint,
  FlagDescriptor,
  FlagKind,
  InvokeInput,
} from "clerc";
import { IMPLICIT_FLAG_VALUE, getCommandFlags } from "clerc";

const MAX_TOOL_NAME_LENGTH = 64;

export interface McpCommandMeta {
  readonly enabled?: boolean;
  readonly name?: string;
  readonly description?: string;
  readonly readOnly?: boolean;
  readonly destructive?: boolean;
  readonly idempotent?: boolean;
}

export interface McpToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Record<string, Record<string, unknown>>;
    readonly required?: readonly string[];
    readonly dependentRequired?: Readonly<Record<string, readonly string[]>>;
    readonly allOf?: readonly Record<string, unknown>[];
    readonly $defs?: Readonly<Record<string, Record<string, unknown>>>;
    readonly additionalProperties: false;
  };
  readonly annotations?: McpToolAnnotations;
}

interface ArgSlot {
  readonly name: string;
  readonly isRequired: boolean;
  readonly isVariadic: boolean;
}

interface FlagSlot {
  readonly name: string;
  readonly kind: FlagKind;
  readonly hasImplicitValue: boolean;
}

export interface McpToolEntry {
  readonly tool: McpToolDefinition;
  readonly commandPath: readonly string[];
  readonly mainArgs: readonly ArgSlot[];
  readonly doubleDashArgs: readonly ArgSlot[];
  readonly argsByName: ReadonlyMap<string, ArgSlot>;
  readonly flags: ReadonlyMap<string, FlagSlot>;
}

export interface McpFilterOptions {
  readonly mcpCommandName?: string;
  readonly filter?: (commandPath: readonly string[]) => boolean;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const getMcpMeta = (
  meta?: Record<string, unknown>,
): McpCommandMeta | undefined => meta?.mcp as McpCommandMeta | undefined;

const isJsonPrimitive = (value: unknown): boolean =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  value === null;

const sanitizeToolName = (raw: string): string =>
  raw
    .replace(/[^\w-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_TOOL_NAME_LENGTH)
    .replace(/_+$/g, "") || "run";

function allocateFlagPropName(
  flagName: string,
  allocated: Set<string>,
): string {
  if (!allocated.has(flagName)) {
    allocated.add(flagName);

    return flagName;
  }
  let candidate = `flag_${flagName}`;
  let suffix = 2;
  while (allocated.has(candidate)) {
    candidate = `flag_${flagName}_${suffix}`;
    suffix++;
  }
  allocated.add(candidate);

  return candidate;
}

function buildAnnotations(
  mcpMeta?: McpCommandMeta,
): McpToolAnnotations | undefined {
  if (!mcpMeta) {
    return undefined;
  }
  const annotations: McpToolAnnotations = {
    ...(mcpMeta.readOnly !== undefined && { readOnlyHint: mcpMeta.readOnly }),
    ...(mcpMeta.destructive !== undefined && {
      destructiveHint: mcpMeta.destructive,
    }),
    ...(mcpMeta.idempotent !== undefined && {
      idempotentHint: mcpMeta.idempotent,
    }),
  };

  return Object.keys(annotations).length > 0 ? annotations : undefined;
}

function hoistDefs(
  schema: Record<string, unknown>,
  defs: Record<string, Record<string, unknown>>,
): Record<string, unknown> {
  const { $schema: _ignored, $defs: rawDefs, ...rest } = schema;
  if (isPlainRecord(rawDefs)) {
    for (const [key, value] of Object.entries(rawDefs)) {
      if (isPlainRecord(value)) {
        defs[key] = value;
      }
    }
  }
  if (isPlainRecord(rest.items)) {
    rest.items = hoistDefs(rest.items, defs);
  }

  return rest;
}

function safeReadJsonSchema(
  toJsonSchema: () => Record<string, unknown>,
  fallback: Record<string, unknown>,
  defs: Record<string, Record<string, unknown>>,
): Record<string, unknown> {
  try {
    const raw = toJsonSchema();
    if (isPlainRecord(raw)) {
      return hoistDefs(raw, defs);
    }
  } catch {
    // Fallback when a schema library cannot represent a type as JSON Schema.
  }

  return { ...fallback };
}

export function listExposedCommands(
  model: CliModel,
  options: McpFilterOptions = {},
): readonly {
  readonly node: CommandNode;
  readonly command: Command;
}[] {
  const { mcpCommandName = "mcp", filter } = options;
  const exposed: {
    readonly node: CommandNode;
    readonly command: Command;
  }[] = [];

  for (const node of model.tree.walkCommands()) {
    const cmd = node.command;
    const mcpMeta = getMcpMeta(cmd.meta);
    if (mcpMeta?.enabled === false) {
      continue;
    }

    const isMcpCommand =
      node.fullPath.length === 1 && node.fullPath[0] === mcpCommandName;
    if (
      mcpMeta?.enabled !== true &&
      (cmd.hidden || cmd.builtin || isMcpCommand)
    ) {
      continue;
    }
    if (filter && !filter(node.fullPath)) {
      continue;
    }

    exposed.push({ node, command: cmd });
  }

  return exposed;
}

function collectArgSchemas(
  args: readonly ArgDescriptor[],
  properties: Record<string, Record<string, unknown>>,
  allocated: Set<string>,
  required: string[],
  defs: Record<string, Record<string, unknown>>,
): {
  readonly mainArgs: ArgSlot[];
  readonly doubleDashArgs: ArgSlot[];
  readonly argsByName: Map<string, ArgSlot>;
} {
  const mainArgs: ArgSlot[] = [];
  const doubleDashArgs: ArgSlot[] = [];
  const argsByName = new Map<string, ArgSlot>();

  for (const arg of args) {
    const fallback = arg.isVariadic
      ? { type: "array", items: { type: "string" } }
      : { type: "string" };
    const prop = safeReadJsonSchema(arg.toJsonSchema, fallback, defs);
    if (arg.description) {
      prop.description = arg.description;
    }
    if (arg.default !== undefined && isJsonPrimitive(arg.default)) {
      prop.default = arg.default;
    }
    properties[arg.name] = prop;
    allocated.add(arg.name);

    const slot: ArgSlot = {
      name: arg.name,
      isRequired: arg.isRequired,
      isVariadic: arg.isVariadic,
    };
    (arg.afterDoubleDash ? doubleDashArgs : mainArgs).push(slot);
    argsByName.set(arg.name, slot);

    if (arg.isRequired && !arg.env) {
      required.push(arg.name);
    }
  }

  return { mainArgs, doubleDashArgs, argsByName };
}

function collectFlagSchemas(
  mergedFlags: readonly FlagDescriptor[],
  properties: Record<string, Record<string, unknown>>,
  allocated: Set<string>,
  required: string[],
  defs: Record<string, Record<string, unknown>>,
): {
  readonly flags: Map<string, FlagSlot>;
  readonly flagPropByName: Map<string, string>;
  readonly envBackedFlags: Set<string>;
} {
  const flags = new Map<string, FlagSlot>();
  const flagPropByName = new Map<string, string>();
  const envBackedFlags = new Set<string>();

  for (const flag of mergedFlags) {
    if (flag.env) {
      envBackedFlags.add(flag.name);
    }
    if (flag.hidden) {
      continue;
    }

    const propName = allocateFlagPropName(flag.name, allocated);
    const hasImplicitValue = flag.implicitValue !== undefined;
    const fallback =
      flag.kind === "boolean"
        ? { type: "boolean" }
        : flag.kind === "counter"
          ? { type: "integer", minimum: 0 }
          : flag.kind === "array"
            ? { type: "array", items: { type: "string" } }
            : { type: "string" };
    const baseSchema = safeReadJsonSchema(flag.toJsonSchema, fallback, defs);
    const schema: Record<string, unknown> = hasImplicitValue
      ? { anyOf: [{ type: "boolean" }, baseSchema] }
      : baseSchema;
    if (flag.description) {
      schema.description = flag.description;
    }
    if (flag.default !== undefined && isJsonPrimitive(flag.default)) {
      schema.default = flag.default;
    }

    properties[propName] = schema;
    if (flag.required && !flag.env) {
      required.push(propName);
    }
    flagPropByName.set(flag.name, propName);
    flags.set(propName, {
      name: flag.name,
      kind: flag.kind,
      hasImplicitValue,
    });
  }

  return { flags, flagPropByName, envBackedFlags };
}

function buildSchemaConstraints(
  constraints: readonly FlagConstraint[],
  slices: readonly (readonly ArgSlot[])[],
  required: readonly string[],
  flagPropByName: ReadonlyMap<string, string>,
  envBackedFlags: ReadonlySet<string>,
): {
  readonly dependentRequired?: Record<string, string[]>;
  readonly allOf?: Record<string, unknown>[];
} {
  const dependentRequired: Record<string, string[]> = {};
  const allOf: Record<string, unknown>[] = [];

  function addDep(src: string, dep: string): void {
    if (src === dep) {
      return;
    }
    const list = Object.hasOwn(dependentRequired, src)
      ? dependentRequired[src]
      : (dependentRequired[src] = []);
    if (!list.includes(dep)) {
      list.push(dep);
    }
  }

  const requiredSet = new Set(required);
  for (const slice of slices) {
    for (let i = 1; i < slice.length; i++) {
      for (let j = 0; j < i; j++) {
        if (!requiredSet.has(slice[j].name)) {
          addDep(slice[i].name, slice[j].name);
        }
      }
    }
  }

  for (const constraint of constraints) {
    const flagEntries = constraint.flags
      .map((name) => {
        const prop = flagPropByName.get(name);

        return prop ? { name, prop } : undefined;
      })
      .filter(
        (entry): entry is { readonly name: string; readonly prop: string } =>
          Boolean(entry),
      );
    const props = flagEntries.map((entry) => entry.prop);

    if (constraint.kind === "together") {
      if (flagEntries.length < 2) {
        continue;
      }
      for (const a of flagEntries) {
        for (const b of flagEntries) {
          if (!envBackedFlags.has(b.name)) {
            addDep(a.prop, b.prop);
          }
        }
      }
    } else if (constraint.kind === "atLeastOne") {
      if (
        props.length > 0 &&
        !constraint.flags.some((f) => envBackedFlags.has(f))
      ) {
        allOf.push({ anyOf: props.map((p) => ({ required: [p] })) });
      }
    } else if (constraint.kind === "exclusive" || constraint.kind === "oneOf") {
      const activeBranches = constraint.branches
        .map((b) => ({
          props: b.flags
            .map((f) => flagPropByName.get(f))
            .filter((p): p is string => Boolean(p)),
          reqProps: b.requiredFlags
            .filter((f) => !envBackedFlags.has(f))
            .map((f) => flagPropByName.get(f))
            .filter((p): p is string => Boolean(p)),
          satisfiableByEnv:
            b.flags.some((f) => envBackedFlags.has(f)) &&
            b.requiredFlags.every((f) => envBackedFlags.has(f)),
        }))
        .filter((b) => b.props.length > 0);

      if (activeBranches.length < 2) {
        continue;
      }

      if (
        constraint.kind === "oneOf" &&
        !activeBranches.some((b) => b.satisfiableByEnv)
      ) {
        allOf.push({
          anyOf: activeBranches.map((b) => {
            if (b.reqProps.length > 0) {
              return { required: b.reqProps };
            }
            if (b.props.length === 1) {
              return { required: b.props };
            }

            return { anyOf: b.props.map((p) => ({ required: [p] })) };
          }),
        });
      }

      for (let i = 0; i < activeBranches.length; i++) {
        for (let j = i + 1; j < activeBranches.length; j++) {
          for (const pi of activeBranches[i].props) {
            for (const pj of activeBranches[j].props) {
              allOf.push({ not: { required: [pi, pj] } });
            }
          }
        }
      }

      for (const b of activeBranches) {
        if (b.props.length > 1 && b.reqProps.length > 0) {
          for (const p of b.props) {
            for (const req of b.reqProps) {
              addDep(p, req);
            }
          }
        }
      }
    }
  }

  return {
    dependentRequired:
      Object.keys(dependentRequired).length > 0 ? dependentRequired : undefined,
    allOf: allOf.length > 0 ? allOf : undefined,
  };
}

function buildToolEntry(
  node: CommandNode,
  cmd: Command,
  model: CliModel,
): McpToolEntry {
  const mcpMeta = getMcpMeta(cmd.meta);
  const properties: Record<string, Record<string, unknown>> = {};
  const allocated = new Set<string>();
  const required: string[] = [];
  const defs: Record<string, Record<string, unknown>> = {};

  const { mainArgs, doubleDashArgs, argsByName } = collectArgSchemas(
    node.args,
    properties,
    allocated,
    required,
    defs,
  );
  const { flags, flagPropByName, envBackedFlags } = collectFlagSchemas(
    getCommandFlags(model, node),
    properties,
    allocated,
    required,
    defs,
  );
  const { dependentRequired, allOf } = buildSchemaConstraints(
    node.constraints,
    [mainArgs, doubleDashArgs],
    required,
    flagPropByName,
    envBackedFlags,
  );

  const baseName =
    mcpMeta?.name ??
    (node.fullPath.length > 0 ? node.fullPath.join("_") : model.meta.name);
  const description =
    mcpMeta?.description ??
    cmd.description ??
    `Run '${[model.meta.name, ...node.fullPath].filter(Boolean).join(" ")}'`;
  const annotations = buildAnnotations(mcpMeta);

  return {
    tool: {
      name: sanitizeToolName(baseName),
      description,
      inputSchema: {
        type: "object",
        properties,
        ...(required.length > 0 ? { required } : {}),
        ...(dependentRequired ? { dependentRequired } : {}),
        ...(allOf ? { allOf } : {}),
        ...(Object.keys(defs).length > 0 ? { $defs: defs } : {}),
        additionalProperties: false,
      },
      ...(annotations ? { annotations } : {}),
    },
    commandPath: node.fullPath,
    mainArgs,
    doubleDashArgs,
    argsByName,
    flags,
  };
}

export function buildToolEntries(
  model: CliModel,
  options?: McpFilterOptions,
): readonly McpToolEntry[] {
  const entries = listExposedCommands(model, options)
    .filter(({ command }) => Boolean(command.run))
    .map(({ node, command }) => buildToolEntry(node, command, model));

  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.tool.name)) {
      throw new Error(`Duplicate MCP tool name: '${entry.tool.name}'`);
    }
    seen.add(entry.tool.name);
  }

  return entries;
}

export function buildToolInvokeInput(
  entry: McpToolEntry,
  input: Readonly<Record<string, unknown>> = {},
): InvokeInput {
  for (const key of Object.keys(input)) {
    if (!entry.argsByName.has(key) && !entry.flags.has(key)) {
      throw new Error(`Unknown argument: '${key}'`);
    }
  }

  const flags: Record<string, unknown> = Object.create(null);
  for (const [propName, info] of entry.flags) {
    if (!Object.hasOwn(input, propName)) {
      continue;
    }
    const value = input[propName];
    if (value === undefined) {
      continue;
    }

    switch (info.kind) {
      case "boolean": {
        if (typeof value !== "boolean") {
          throw new TypeError(
            `Invalid value for '${propName}': expected boolean`,
          );
        }
        flags[info.name] = value;

        break;
      }
      case "counter": {
        if (
          typeof value !== "number" ||
          !Number.isSafeInteger(value) ||
          value < 0
        ) {
          throw new Error(
            `Invalid value for '${propName}': expected a non-negative safe integer`,
          );
        }
        flags[info.name] = value;

        break;
      }
      case "array": {
        if (!Array.isArray(value)) {
          throw new TypeError(
            `Invalid value for '${propName}': expected array`,
          );
        }
        flags[info.name] = value;

        break;
      }
      case "single": {
        if (info.hasImplicitValue && typeof value === "boolean") {
          if (value) {
            flags[info.name] = IMPLICIT_FLAG_VALUE;
          }
        } else {
          flags[info.name] = value;
        }

        break;
      }
    }
  }

  const args: Record<string, unknown> = Object.create(null);
  const doubleDash: string[] = [];

  function collectSlice(
    slots: readonly ArgSlot[],
    collectDoubleDash?: string[],
  ): void {
    let firstOmitted: string | undefined;
    for (const arg of slots) {
      const value = Object.hasOwn(input, arg.name)
        ? input[arg.name]
        : undefined;
      if (value === undefined) {
        firstOmitted ??= arg.name;

        continue;
      }

      if (arg.isVariadic) {
        if (!Array.isArray(value)) {
          throw new TypeError(
            `Invalid value for '${arg.name}': expected array`,
          );
        }
        if (value.length === 0) {
          firstOmitted ??= arg.name;
          if (!arg.isRequired) {
            args[arg.name] = value;
          }

          continue;
        }
      }

      if (firstOmitted !== undefined) {
        throw new Error(
          `Cannot provide positional argument '${arg.name}' without preceding argument '${firstOmitted}'`,
        );
      }

      args[arg.name] = value;
      if (collectDoubleDash) {
        if (arg.isVariadic) {
          for (const item of value as unknown[]) {
            collectDoubleDash.push(String(item));
          }
        } else {
          collectDoubleDash.push(String(value));
        }
      }
    }
  }

  collectSlice(entry.mainArgs);
  collectSlice(entry.doubleDashArgs, doubleDash);

  return {
    commandPath: entry.commandPath,
    args,
    flags,
    ...(doubleDash.length > 0 ? { doubleDash } : {}),
  };
}
