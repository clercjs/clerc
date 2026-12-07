import path from "node:path";

export function clientConfig({
  name,
  bin,
  http,
  port,
  cwd,
  include,
  exclude,
  readOnly,
}: {
  readonly name: string;
  readonly bin: readonly string[];
  readonly http: boolean;
  readonly port: number;
  readonly cwd: string | undefined;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly readOnly: boolean;
}): string {
  const args = [
    "mcp",
    ...(cwd === undefined ? [] : [`--cwd=${path.resolve(cwd)}`]),
    ...include.map((commandName) => `--include=${commandName}`),
    ...exclude.map((commandName) => `--exclude=${commandName}`),
    ...(readOnly ? ["--read-only"] : []),
  ];
  const server = http
    ? { type: "http", url: `http://127.0.0.1:${port}/mcp` }
    : { command: bin[0], args: [...bin.slice(1), ...args] };

  return JSON.stringify({ mcpServers: { [name]: server } }, null, 2);
}
