import { styleText } from "node:util";

export type StyleFormat = Parameters<typeof styleText>[0];

export interface ThemeStyleMap {
  readonly brand: StyleFormat;
  readonly heading: StyleFormat;
  readonly command: StyleFormat;
  readonly flag: StyleFormat;
  readonly placeholder: StyleFormat;
  readonly muted: StyleFormat;
  readonly error: StyleFormat;
  readonly warn: StyleFormat;
  readonly success: StyleFormat;
  readonly info: StyleFormat;
  readonly accent: StyleFormat;
  readonly code: StyleFormat;
  readonly bold: StyleFormat;
  readonly dim: StyleFormat;
}

export type ThemeToken = keyof ThemeStyleMap;

export type Theme = {
  readonly enabled: boolean;
} & Readonly<Record<ThemeToken, (text: string) => string>>;

export const defaultThemeStyles: ThemeStyleMap = {
  brand: ["bold", "cyan"],
  heading: ["bold", "green"],
  command: ["bold", "cyan"],
  flag: ["bold", "cyan"],
  placeholder: "cyan",
  muted: "gray",
  error: ["bold", "red"],
  warn: "yellow",
  success: "green",
  info: "blue",
  accent: "cyan",
  code: "bold",
  bold: "bold",
  dim: "dim",
};

const THEME_TOKENS = Object.keys(defaultThemeStyles) as readonly ThemeToken[];
const identity = (text: string): string => text;

function buildTheme(enabled: boolean, styles?: ThemeStyleMap): Theme {
  const theme: Record<string, unknown> = { enabled };
  for (const token of THEME_TOKENS) {
    const format = styles?.[token];
    const hasFormat =
      format !== undefined && (!Array.isArray(format) || format.length > 0);
    theme[token] =
      enabled && hasFormat
        ? (text: string) => styleText(format, text, { validateStream: false })
        : identity;
  }

  return Object.freeze(theme) as Theme;
}

const PLAIN_THEME = buildTheme(false);
let cachedDefaultColorTheme: Theme | undefined;

export function createTheme(
  enabled: boolean,
  overrides?: Partial<ThemeStyleMap>,
): Theme {
  if (!enabled) {
    return PLAIN_THEME;
  }
  if (!overrides) {
    return (cachedDefaultColorTheme ??= buildTheme(true, defaultThemeStyles));
  }

  const merged: Record<string, StyleFormat> = { ...defaultThemeStyles };
  let hasOverride = false;
  for (const token of THEME_TOKENS) {
    const value = overrides[token];
    if (value !== undefined) {
      merged[token] = value;
      hasOverride = true;
    }
  }

  if (!hasOverride) {
    return (cachedDefaultColorTheme ??= buildTheme(true, defaultThemeStyles));
  }

  return buildTheme(true, merged as unknown as ThemeStyleMap);
}
