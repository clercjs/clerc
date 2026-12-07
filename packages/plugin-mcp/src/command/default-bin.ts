import process from "node:process";

const parentOnlyArgPattern = /^--(?:inspect|watch)/;

export function defaultBin(): string[] {
  const [, script] = process.argv;
  const execArgv = process.execArgv.filter(
    (arg) => !parentOnlyArgPattern.test(arg),
  );

  return script && script !== process.execPath
    ? [process.execPath, ...execArgv, script]
    : [process.execPath];
}
