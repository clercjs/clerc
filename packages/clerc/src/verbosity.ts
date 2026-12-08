import type { LogLevel } from "@clerc/ui";

import type { Middleware } from "./middleware";
import { middleware } from "./middleware";
import { Types } from "./schema";

export interface VerbosityOptions {
  /**
   * Log level applied when `--quiet` / `-q` is passed.
   *
   * @default "error"
   */
  readonly quietLevel?: LogLevel;
  /**
   * Log level applied when `--verbose` / `-v` is passed.
   *
   * @default "debug"
   */
  readonly verboseLevel?: LogLevel;
}

export function verbosity(
  options?: VerbosityOptions,
): Middleware<{ quiet: boolean; verbose: number }> {
  const quietLevel = options?.quietLevel ?? "error";
  const verboseLevel = options?.verboseLevel ?? "debug";

  return middleware({
    flags: {
      quiet: {
        type: Boolean,
        short: "q",
        negatable: false,
        description: "Suppress non-error output",
      },
      verbose: {
        type: Types.Counter,
        short: "v",
        description: "Enable verbose debug logging",
      },
    },
    async run(ctx, next) {
      if (ctx.flags.quiet) {
        ctx.log.level = quietLevel;
      } else if (ctx.flags.verbose > 0) {
        ctx.log.level = verboseLevel;
      }
      await next();
    },
  });
}
