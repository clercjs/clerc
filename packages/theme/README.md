# @clerc/theme

Terminal color theme and styling helpers for Node.js CLIs.

## Usage

```ts
import { detectColor } from "@clerc/terminal";
import { createTheme } from "@clerc/theme";

const theme = createTheme(detectColor());
console.log(theme.brand("acme"), theme.muted("v2.0.0"));
```
