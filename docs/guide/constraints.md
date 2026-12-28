---
title: Constraints
---

# Constraints

Declare flag relationships inside `flags` using `oneOf`, `exclusive`, `together`, and `atLeastOne`, and validate value-level rules with `check`. One definition drives **TypeScript discriminated-union narrowing**, runtime validation, `--help` badges, and shell completions.

## Flag Constraint Combinators

Pass combinators directly to `flags`, or mix them inside an array `[...]` with plain flag objects and `group()`:

```ts
import { Types, command, exclusive, group, oneOf, together } from "clerc";

const serve = command("serve <env>", {
  args: { env: Types.Enum("staging", "prod") },
  flags: [
    oneOf(
      { token: { type: String, required: true, env: "ACME_TOKEN" } },
      { tokenFile: { type: String, required: true, env: "ACME_TOKEN_FILE" } },
    ),
    exclusive({ json: Boolean }, { yaml: Boolean }),
    group(
      "TLS Options",
      together({
        tlsKey: { type: String, required: true },
        tlsCert: { type: String, required: true },
      }),
    ),
  ],
  run(ctx) {
    // oneOf narrows tokenFile to `string` when token is undefined
    const auth = ctx.flags.token ?? ctx.flags.tokenFile;
    //    ^?

    // together narrows tlsKey to `string` once tlsCert is checked
    if (ctx.flags.tlsCert) {
      ctx.flags.tlsKey;
      //        ^?
    }
  },
});
```

| Combinator                         | Runtime behavior                                       | TypeScript narrowing                                        |
| ---------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| `oneOf(branch1, branch2, ...)`     | Exactly one branch must be provided.                   | Discriminated union across branches.                        |
| `exclusive(branch1, branch2, ...)` | At most one branch may be provided.                    | Discriminated union of each active branch + all-inactive.   |
| `together(flags)`                  | All flags in `flags` must be provided, or none at all. | Union of all-present and all-undefined (`false` for bools). |
| `atLeastOne(flags)`                | At least one flag in `flags` must be provided.         | Standard inferred flag types.                               |

Chain `.message(text)` and `.hints(...hints)` on any combinator to customize its error diagnostic (both methods are immutable):

```ts
import { exclusive } from "clerc";

const format = exclusive({ json: Boolean }, { yaml: Boolean })
  .message("choose only one output format")
  .hints("pass either '--json' or '--yaml'");
```

<CliPlayground demo="constraints/flagConstraints" />

## Cross-Field Checks (`check`)

For value-dependent rules or rules spanning both `args` and `flags`, pass `check` (a function or array of functions) on `command()`, `middleware()`, or `cli()`. Each check receives `{ args, flags, provided, terminal }` and returns an error string, `{ message, detail?, hints? }`, or `undefined`:

```ts
import { cli, command, exclusive } from "clerc";

const listen = command("listen", {
  flags: {
    port: {
      type: Number,
      short: "p",
      default: 3000,
      description: "Port to listen on (below 1024 requires --sudo)",
    },
    sudo: {
      type: Boolean,
      description: "Allow privileged ports",
    },
  },
  check({ flags }) {
    if (flags.port < 1024 && !flags.sudo) {
      return {
        message: "ports below 1024 require '--sudo'",
        hints: [`pass '--sudo' or choose a port >= 1024`],
      };
    }
  },
  run({ flags, log }) {
    log.success(`Listening on port ${flags.port}`);
  },
});

const app = cli({
  name: "acme",
  version: "2.0.0",
  flags: exclusive({ json: Boolean }, { yaml: Boolean }),
  commands: [listen],
});
```

<CliPlayground demo="constraints/customChecks" />

## Execution Order and Integrations

Constraints and `check` run **after** argument/flag parsing, `env` fallbacks, required checks, and schema validation, and **before** middlewares and `run()`.

::: info `--help` and `--version`
`--help` and `--version` are handled before constraint checks.
:::

- **Errors**: Violations throw `ConstraintError` (`code: "ERR_CONSTRAINT"`, exit code `2`) with `env` hints and the command's `usage` line.
- **`--help`**: Constraints render inline (`[conflicts: --yaml]`, `[with: --tls-cert]`, `[one of: ...]`) or on group headings (`TLS OPTIONS  [together]`).
- **`@clerc/plugin-completions`**: `exclusive` and `oneOf` hide conflicting flags once a partner is present.
- **`@clerc/plugin-mcp`**: Tool calls run the same checks and return `ConstraintError` as tool errors.
