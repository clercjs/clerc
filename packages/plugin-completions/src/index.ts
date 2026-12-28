import type { Command, CommandContext } from "clerc";
import { ClercError, Types, command } from "clerc";

import { formatCompletionOutput, resolveCompletions } from "./complete";
import type { SupportedShell } from "./directives";
import { SUPPORTED_SHELLS, ShellCompDirective } from "./directives";
import {
  detectShell,
  installCompletions,
  resolveInstallPlan,
  uninstallCompletions,
} from "./install";
import { renderCompletionScript } from "./shells";

export type {
  ResolveCompletionsOptions,
  ResolvedCompletions,
} from "./complete";
export type { SupportedShell } from "./directives";
export type {
  CompletionInstallPlan,
  InstallCompletionsOptions,
  InstallCompletionsResult,
  ResolveInstallPlanOptions,
  UninstallCompletionsOptions,
  UninstallCompletionsResult,
} from "./install";
export {
  SUPPORTED_SHELLS,
  ShellCompDirective,
  detectShell,
  formatCompletionOutput,
  installCompletions,
  renderCompletionScript,
  resolveCompletions,
  resolveInstallPlan,
  uninstallCompletions,
};

export interface CompletionsOptions {
  /**
   * Executable command invoked by the generated shell completion script when
   * resolving dynamic `complete(ctx)` handlers. Defaults to
   * `ctx.model.meta.name`.
   */
  readonly executable?: string;
}

const supportedShellEnum = Types.Enum(...SUPPORTED_SHELLS);

const optionalShellArgs = {
  shell: {
    description: "Shell type (auto-detected if omitted)",
    type: supportedShellEnum,
  },
} as const;

const dryRunFlags = {
  dryRun: {
    type: Boolean,
    short: "n",
    description: "Show target files without modifying disk",
  },
} as const;

function resolveInstallShell(
  ctx: CommandContext<
    { readonly shell: SupportedShell | undefined },
    { readonly dryRun: boolean }
  >,
  action: "install" | "uninstall",
): SupportedShell | undefined {
  const shell = ctx.args.shell ?? detectShell(ctx.terminal.env);
  if (!shell) {
    throw new ClercError("could not detect shell from environment", {
      code: "ERR_UNSUPPORTED_SHELL",
    }).addHint(
      `specify a shell explicitly: '${ctx.model.meta.name} completions ${action} <${SUPPORTED_SHELLS.join("|")}>'`,
    );
  }
  if (!ctx.flags.dryRun) {
    return shell;
  }
  const plan = resolveInstallPlan(shell, ctx.model.meta.name, {
    env: ctx.terminal.env,
  });
  ctx.log.info(
    `Dry run: would ${action === "install" ? "install" : "remove"} ${shell} completions`,
    `script: ${plan.scriptPath}`,
    ...(plan.rcPath ? [`rc: ${plan.rcPath}`] : []),
  );

  return undefined;
}

export function completions(options: CompletionsOptions = {}): Command[] {
  const installCmd = command("install [shell]", {
    description: "Install shell completions",
    builtin: true,
    args: optionalShellArgs,
    flags: dryRunFlags,
    async run(ctx) {
      const shell = resolveInstallShell(ctx, "install");
      if (!shell) {
        return;
      }

      const result = await installCompletions({
        shell,
        model: ctx.model,
        executable: options.executable,
        env: ctx.terminal.env,
      });
      ctx.log.success(
        `Installed ${shell} completions`,
        `script: ${result.scriptPath}`,
        ...(result.rcPath && result.rcUpdated
          ? [`updated: ${result.rcPath}`]
          : []),
      );
      ctx.log.info(result.reloadHint);
    },
  });

  const uninstallCmd = command("uninstall [shell]", {
    description: "Remove installed shell completions",
    builtin: true,
    args: optionalShellArgs,
    flags: dryRunFlags,
    async run(ctx) {
      const shell = resolveInstallShell(ctx, "uninstall");
      if (!shell) {
        return;
      }

      const result = await uninstallCompletions({
        shell,
        name: ctx.model.meta.name,
        env: ctx.terminal.env,
      });
      if (!result.scriptRemoved && !result.rcUpdated) {
        ctx.log.info(`No ${shell} completions found to remove`);

        return;
      }

      ctx.log.success(
        `Removed ${shell} completions`,
        ...(result.scriptRemoved ? [`removed: ${result.scriptPath}`] : []),
        ...(result.rcPath && result.rcUpdated
          ? [`updated: ${result.rcPath}`]
          : []),
      );
    },
  });

  const completionsCmd = command("completions <shell>", {
    description: "Generate shell completion scripts",
    builtin: true,
    args: {
      shell: { description: "Shell type", type: supportedShellEnum },
    },
    commands: [installCmd, uninstallCmd],
    run(ctx) {
      ctx.terminal.stdout.writeLine(
        renderCompletionScript(ctx.args.shell, ctx.model, options.executable),
      );
    },
  });

  const completeCmd = command("complete -- [input...]", {
    hidden: true,
    builtin: true,
    async run(ctx) {
      try {
        const resolved = await resolveCompletions(ctx.model, ctx.args.input, {
          terminal: ctx.terminal,
        });
        ctx.terminal.stdout.writeLine(formatCompletionOutput(resolved));
      } catch {
        ctx.terminal.stdout.writeLine(`:${ShellCompDirective.Error}`);
      }
    },
  });

  return [completionsCmd, completeCmd];
}
