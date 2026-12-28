import type { Theme } from "@clerc/theme";
import { LOG_GUTTER, formatLogLabel } from "@clerc/ui";

import {
  ClercError,
  NoCommandError,
  UnknownCommandError,
  shouldAttachUsage,
} from "./errors";
import { formatCommandUsage } from "./help/document";
import { findClosest } from "./suggest";
import type { CliModel } from "./types";

const COMMAND_DISTANCE_THRESHOLD = 4;

export function enrichCommandError(
  error: unknown,
  model: CliModel,
  commandPath: readonly string[] = [],
): void {
  if (!(error instanceof ClercError)) {
    return;
  }

  const { tree } = model;

  if (error instanceof NoCommandError) {
    const visible = tree
      .listVisibleChildren(tree.root)
      .map((node) => node.name);
    if (visible.length > 0 && error.hints.length === 0) {
      error.addHint(`available commands: ${visible.join(", ")}`);
    }

    return;
  }

  if (error instanceof UnknownCommandError && error.hints.length === 0) {
    const parentNode =
      error.parentPath.length > 0 ? tree.findNode(error.parentPath) : tree.root;
    const visible = tree.listVisibleChildren(parentNode);
    const candidates = visible.map((node) => node.fullPath.join(" "));
    if (candidates.length === 0) {
      return;
    }

    const match = findClosest(
      error.commandName,
      candidates,
      COMMAND_DISTANCE_THRESHOLD,
    );
    if (match) {
      error.addHint(`a similar command exists: '${match}'`);
    } else if (error.parentPath.length > 0) {
      error.addHint(
        `available subcommands: ${visible.map((node) => node.name).join(", ")}`,
      );
    }

    return;
  }

  if (error.usage === undefined && shouldAttachUsage(error.code)) {
    error.usage = formatCommandUsage(model, commandPath);
  }
}

export interface FormatDiagnosticOptions {
  readonly theme: Theme;
  readonly name?: string;
  readonly commandPath?: readonly string[];
  readonly verbose?: boolean;
  readonly showHelpHint?: boolean;
}

/**
 * Formats any error using Clerc v2 Cargo/Clap-inspired diagnostic style.
 */
export function formatDiagnostic(
  error: unknown,
  options: FormatDiagnosticOptions,
): string {
  const {
    theme,
    name,
    commandPath,
    verbose = false,
    showHelpHint = true,
  } = options;
  const err = Error.isError(error) ? error : undefined;
  const lines: string[] = [
    `${formatLogLabel("error", theme.error)} ${err ? err.message : String(error)}`,
  ];

  if (error instanceof ClercError) {
    if (error.detail) {
      for (const line of error.detail.split("\n")) {
        lines.push(`${LOG_GUTTER}${theme.muted(line)}`);
      }
    }

    if (error.hints.length > 0) {
      lines.push("");
      for (const hint of error.hints) {
        lines.push(
          `${formatLogLabel("tip", (s) => theme.bold(theme.accent(s)))} ${hint}`,
        );
      }
    }

    if (error.usage) {
      lines.push("");
      lines.push(`${formatLogLabel("usage", theme.bold)} ${error.usage}`);
    }

    if (showHelpHint && name && error.exitCode === 2) {
      const cmdPart =
        commandPath && commandPath.length > 0
          ? ` ${commandPath.join(" ")}`
          : "";
      lines.push("");
      lines.push(
        `${LOG_GUTTER}${theme.muted(
          `For more information, try '${name}${cmdPart} --help'.`,
        )}`,
      );
    }
  } else if (err?.cause !== undefined) {
    const causeMsg = Error.isError(err.cause)
      ? err.cause.message
      : String(err.cause);
    lines.push(`${LOG_GUTTER}${theme.muted(`caused by: ${causeMsg}`)}`);
  }

  if (verbose && err?.stack) {
    lines.push("");
    lines.push(theme.muted(err.stack));
  }

  return lines.join("\n");
}
