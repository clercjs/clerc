import type { CliModel } from "clerc";

import type { SupportedShell } from "../directives";
import { buildCompletionSpec } from "../spec";
import { renderBashScript } from "./bash";
import { renderFishScript } from "./fish";
import { renderPowerShellScript } from "./powershell";
import { renderZshScript } from "./zsh";

const RENDERERS = {
  zsh: renderZshScript,
  bash: renderBashScript,
  fish: renderFishScript,
  powershell: renderPowerShellScript,
} as const;

export const renderCompletionScript = (
  shell: SupportedShell,
  model: CliModel,
  executable?: string,
): string => RENDERERS[shell](buildCompletionSpec(model, executable));
