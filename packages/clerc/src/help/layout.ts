import { wrapText } from "@clerc/ui";
import stringWidth from "fast-string-width";

interface StructuredCell {
  readonly text?: string;
  readonly tags?: readonly string[];
}

export type TwoColumnRow = readonly [left: string, right: StructuredCell];

interface TwoColumnOptions {
  readonly indent?: number;
  readonly gap?: number;
  readonly maxWidth?: number;
  readonly maxLeftWidth?: number;
  readonly colWidth?: number;
}

export const MAX_READABLE_WIDTH = 120;

function wrapStructuredCell(cell: StructuredCell, maxWidth: number): string[] {
  const lines = cell.text ? wrapText(cell.text, maxWidth) : [];
  const tags = cell.tags?.filter((t) => t.length > 0) ?? [];

  if (tags.length === 0) {
    return lines;
  }

  let hasTextOnLastLine = lines.length > 0;
  for (const [i, tag] of tags.entries()) {
    const tagWidth = stringWidth(tag);

    if (lines.length === 0) {
      lines.push(tag);
      hasTextOnLastLine = false;

      continue;
    }

    const sep = i === 0 && hasTextOnLastLine ? "  " : " ";
    const lastIdx = lines.length - 1;
    const lastWidth = stringWidth(lines[lastIdx]);

    if (lastWidth + sep.length + tagWidth <= maxWidth) {
      lines[lastIdx] = `${lines[lastIdx]}${sep}${tag}`;
    } else {
      lines.push(tag);
    }
    hasTextOnLastLine = false;
  }

  return lines;
}

export function measureColumnWidth(
  rows: readonly TwoColumnRow[],
  options: Pick<TwoColumnOptions, "maxWidth" | "maxLeftWidth"> = {},
): number {
  const maxWidth = Math.min(options.maxWidth ?? 100, MAX_READABLE_WIDTH);
  const maxLeftCap =
    options.maxLeftWidth ??
    Math.min(34, Math.max(24, Math.floor(maxWidth * 0.38)));

  let maxLeft = 0;
  for (const [left] of rows) {
    const w = stringWidth(left);
    if (w > maxLeft) {
      maxLeft = w;
    }
  }

  return Math.min(maxLeft, maxLeftCap);
}

export function formatTwoColumn(
  rows: readonly TwoColumnRow[],
  options: TwoColumnOptions = {},
): string[] {
  if (rows.length === 0) {
    return [];
  }

  const indentSize = options.indent ?? 2;
  const indent = " ".repeat(indentSize);
  const gap = options.gap ?? 3;
  const maxWidth = Math.min(options.maxWidth ?? 100, MAX_READABLE_WIDTH);
  const colWidth = options.colWidth ?? measureColumnWidth(rows, options);
  const prefixWidth = indentSize + colWidth + gap;
  const rightBudget = Math.max(20, maxWidth - prefixWidth);
  const hangingIndent = " ".repeat(prefixWidth);

  const output: string[] = [];

  for (const [left, right] of rows) {
    const leftW = stringWidth(left);
    const wrappedRight = wrapStructuredCell(right, rightBudget);

    if (wrappedRight.length === 0) {
      output.push(`${indent}${left}`);

      continue;
    }

    const overflows = leftW > colWidth;
    if (overflows) {
      output.push(`${indent}${left}`);
    } else {
      const padding = " ".repeat(colWidth - leftW + gap);
      output.push(`${indent}${left}${padding}${wrappedRight[0]}`);
    }

    for (let j = overflows ? 0 : 1; j < wrappedRight.length; j++) {
      output.push(`${hangingIndent}${wrappedRight[j]}`);
    }
  }

  return output;
}
