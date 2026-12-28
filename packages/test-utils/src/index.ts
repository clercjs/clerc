import type {
  Cli,
  CliOptions,
  CliWithDefaultOptions,
  FlagsInput,
  MemoryTerminal,
  MemoryTerminalOptions,
  Middleware,
} from "clerc";
import { cli, createMemoryTerminal } from "clerc";

export { createMemoryTerminal };
export type { MemoryTerminal, MemoryTerminalOptions };

const TEST_CLI_DEFAULTS = {
  name: "test",
  description: "Test CLI",
  version: "1.0.0",
} as const;

export const createTestCli = <
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
>(
  options?: CliWithDefaultOptions<Use, F> | CliOptions<Use, F>,
): Cli => cli({ ...TEST_CLI_DEFAULTS, ...options } as CliOptions<Use, F>);

export const createTestBaseCli = <
  const Use extends readonly Middleware<any, any>[] = readonly [],
  const F extends FlagsInput = {},
>(
  options?: CliWithDefaultOptions<Use, F> | CliOptions<Use, F>,
): Cli =>
  cli({
    ...TEST_CLI_DEFAULTS,
    help: false,
    ...options,
  } as CliOptions<Use, F>);
