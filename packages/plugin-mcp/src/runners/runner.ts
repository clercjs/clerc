export interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly signal?: NodeJS.Signals | null;
}

export type Runner = (
  argv: string[],
  signal: AbortSignal,
) => Promise<RunResult>;
