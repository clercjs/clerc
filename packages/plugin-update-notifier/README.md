# @clerc/plugin-update-notifier

Middleware that checks npm for newer package versions while your [Clerc](https://clerc.so1ve.dev) CLI runs.

## Usage

```ts
import { updateNotifier } from "@clerc/plugin-update-notifier";
import { cli } from "clerc";

const app = cli({
  name: "acme-cli",
  version: "2.0.0",
  use: [updateNotifier()],
  commands: [
    // ...
  ],
});
```
