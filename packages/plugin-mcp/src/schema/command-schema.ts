import type { CommandNode, FlagDescriptor } from "clerc";
import * as z from "zod";

import type { Input } from "./argv";
import { flagArgs, positionalArgs } from "./argv";
import { argField, flagField, isExposed } from "./fields";

export interface CommandSchema {
  readonly inputSchema: z.ZodObject;
  readonly toArgv: (input: Input) => string[];
}

export function commandSchema(
  node: CommandNode,
  flags: readonly FlagDescriptor[],
): CommandSchema {
  const shape: Record<string, z.ZodType> = Object.create(null);
  function define(name: string, schema: z.ZodType): void {
    if (Object.hasOwn(shape, name)) {
      throw new Error(
        `Command "${node.fullPath.join(" ")}" defines "${name}" more than once`,
      );
    }
    shape[name] = schema;
  }

  for (const arg of node.args) {
    if (isExposed(arg)) {
      define(arg.name, argField(arg));
    }
  }

  const visibleFlags = flags.filter(
    (flag) => flag.meta?.mcp?.enabled ?? !flag.hidden,
  );
  for (const flag of visibleFlags) {
    define(flag.name, flagField(flag));
  }

  const mainArgs = node.args.filter((arg) => !arg.afterDoubleDash);
  const afterArgs = node.args.filter((arg) => arg.afterDoubleDash);
  const hasDoubleDash =
    afterArgs.length > 0 || Boolean(node.command?.argTokens.includes("--"));
  const passesRest = node.command?.stopParsing !== undefined;
  if (passesRest) {
    define(
      "rest",
      z
        .array(z.string())
        .optional()
        .describe("Extra arguments passed through verbatim"),
    );
  }

  return {
    inputSchema: z.strictObject(shape),
    toArgv: (input) => {
      const main = positionalArgs(mainArgs, input, hasDoubleDash);
      const after = positionalArgs(afterArgs, input, false);
      const needsSeparator =
        !hasDoubleDash &&
        (main.some((value) => value.startsWith("-")) ||
          (main.length > 0 &&
            (node.children.has(main[0]) || node.aliasIndex.has(main[0]))));

      return [
        ...node.fullPath,
        ...visibleFlags.flatMap((flag) => flagArgs(flag, input[flag.name])),
        ...(needsSeparator ? ["--"] : []),
        ...main,
        ...(after.length > 0 ? ["--", ...after] : []),
        ...(passesRest ? ((input.rest as string[] | undefined) ?? []) : []),
      ];
    },
  };
}
