# @clerc/terminal

Zero-dependency terminal streams, capability detection, and in-memory test terminal for Node.js CLIs.

## Usage

```ts
import {
  createMemoryTerminal,
  createTerminal,
  detectColor,
  detectUnicode,
} from "@clerc/terminal";

const terminal = createTerminal();
terminal.stdout.writeLine(detectUnicode() ? "ready ›" : "ready >");

const mem = createMemoryTerminal({ color: detectColor() });
mem.stdout.write("raw");
```
