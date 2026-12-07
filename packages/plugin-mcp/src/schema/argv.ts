import type { ArgDescriptor, FlagDescriptor } from "clerc";

import { isExposed } from "./fields";

export type Input = Record<string, unknown>;

export function flagArgs(flag: FlagDescriptor, value: unknown): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (flag.kind === "counter") {
    return Array.from<string>({ length: Number(value) }).fill(flag.target);
  }
  if (flag.kind === "array") {
    return (value as unknown[]).map((item) => `${flag.target}=${String(item)}`);
  }
  if (flag.implicitValue !== undefined && typeof value === "boolean") {
    return value ? [flag.target] : [];
  }

  return [`${flag.target}=${String(value)}`];
}

export function positionalArgs(
  positionals: readonly ArgDescriptor[],
  input: Input,
  rejectFlags: boolean,
): string[] {
  const args: string[] = [];
  let missing: string | undefined;
  for (const arg of positionals) {
    const value = isExposed(arg) ? input[arg.name] : undefined;
    if (value === undefined || value === null) {
      missing ??= arg.name;

      continue;
    }
    if (missing !== undefined) {
      throw new Error(`"${arg.name}" cannot be set without "${missing}"`);
    }
    for (const item of [value].flat()) {
      const text = String(item);
      if (rejectFlags && text.startsWith("-")) {
        throw new Error(
          `"${arg.name}" cannot start with "-", it would be parsed as a flag`,
        );
      }
      args.push(text);
    }
  }

  return args;
}
