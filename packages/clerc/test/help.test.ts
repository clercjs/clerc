import { createMemoryTerminal, createTestCli } from "@clerc/test-utils";
import { describe, expect, it } from "vitest";

import { Types, cli, command, exclusive, group } from "../src";

describe("built-in v2 editorial help", () => {
  it("renders clean header, unified section headings, and aligned columns", async () => {
    const terminal = createMemoryTerminal({ columns: 96 });

    const build = command("build <entry>", {
      aliases: ["b"],
      description: "Compile source files",
      args: {
        entry: { description: "Entry file path" },
      },
      flags: [
        {
          output: { type: String, short: "o", description: "Output directory" },
          port: {
            type: Number,
            short: "p",
            default: 3000,
            env: "PORT",
            description: "Server port",
          },
          verbose: {
            type: Boolean,
            short: "v",
            description: "Enable verbose output",
          },
          format: {
            type: Types.Enum("json", "yaml"),
            default: "json",
            description: "Output format",
          },
          secret: {
            type: String,
            hidden: true,
          },
        },
        group("Input Options", {
          src: {
            type: String,
            description: "Source directory",
          },
          cache: {
            type: Boolean,
            default: true,
            description: "Use build cache",
          },
        }),
      ],
      run() {},
    });

    const app = cli({
      name: "acme",
      version: "2.0.0",
      description: "Build and deploy modern TypeScript apps",
      examples: [
        ["$ acme build src/index.ts -p 8080", "Build with custom port"],
      ],
      notes: ["Set NO_COLOR=1 to disable ANSI colors."],
      commands: [group("Core", [build])],
    });

    await app.run(["build", "--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "acme build v2.0.0  alias: b
      Compile source files

      Usage:
        acme build [options] <entry>

      Arguments:
        <entry>                     Entry file path

      Options:
        -o, --output <string>       Output directory
        -p, --port <number>         Server port  [default: 3000] [env: PORT]
        -v, --verbose               Enable verbose output
            --format <json|yaml>    Output format  [default: json]

      Input Options:
            --src <string>          Source directory
            --cache, --no-cache     Use build cache  [default: true]

      Global Options:
        -h, --help                  Show help
      "
    `);

    terminal.clear();
    await app.run(["--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "acme v2.0.0
      Build and deploy modern TypeScript apps

      Usage:
        acme <command> [options]

      Core:
        build (b)        Compile source files

      Other Commands:
        version          Show version
        help             Show help for a command

      Options:
        -V, --version    Show version
        -h, --help       Show help

      Examples:
        # Build with custom port
        $ acme build src/index.ts -p 8080

      Notes:
        Set NO_COLOR=1 to disable ANSI colors.
      "
    `);
  });

  it("decouples command and option columns when an option is very wide", async () => {
    const terminal = createMemoryTerminal({ columns: 100 });
    const app = cli({
      name: "acme",
      version: "1.0.0",
      flags: {
        experimentalModuleResolution: {
          type: String,
          description: "Resolution strategy",
        },
      },
      commands: [command("db", { description: "Database tools", run() {} })],
    });

    await app.run(["--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "acme v1.0.0

      Usage:
        acme <command> [options]

      Commands:
        db         Database tools
        version    Show version
        help       Show help for a command

      Options:
            --experimental-module-resolution <string>
                                              Resolution strategy
        -V, --version                         Show version
        -h, --help                            Show help
      "
    `);
  });

  it("renders stacked examples and notes cleanly on narrow terminals", async () => {
    const terminal = createMemoryTerminal({ columns: 68, unicode: false });
    const app = cli({
      name: "acme",
      version: "2.0.0",
      examples: [
        ["$ acme deploy prod --port 8080 -n", "Preview a production deploy"],
        "$ acme deploy staging",
      ],
      notes: ["Keep it tidy."],
      commands: [command("deploy", { description: "Deploy app", run() {} })],
    });

    await app.run(["--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "acme v2.0.0

      Usage:
        acme <command> [options]

      Commands:
        deploy          Deploy app
        version         Show version
        help            Show help for a command

      Options:
        -V, --version   Show version
        -h, --help      Show help

      Examples:
        # Preview a production deploy
        $ acme deploy prod --port 8080 -n

        $ acme deploy staging

      Notes:
        Keep it tidy.
      "
    `);
  });

  it("shows subcommands when a namespace-only parent command is invoked", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [
        command("db", {
          commands: [
            command("migrate", { description: "Run migrations", run() {} }),
            command("seed", { description: "Seed data", run() {} }),
          ],
        }),
      ],
    });

    await app.run(["db"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "test db v1.0.0

      Usage:
        test db <command> [options]

      Subcommands:
        migrate      Run migrations
        seed         Seed data

      Options:
        -h, --help   Show help
      "
    `);
  });

  it("does not render blank Arguments section when only -- parameter is defined", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli({
      commands: [command("exec --", { run() {} })],
    });

    await app.run(["exec", "--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "test exec v1.0.0

      Usage:
        test exec [options] [--]

      Options:
        -h, --help   Show help
      "
    `);
  });

  it("renders dynamic CLI name in help command examples", async () => {
    const terminal = createMemoryTerminal();
    const app = createTestCli();

    await app.run(["help", "help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "test help v1.0.0
      Show help for a command

      Usage:
        test help [options] [command...]

      Arguments:
        [command...]   Command to inspect

      Options:
        -h, --help     Show help

      Examples:
        # Show general help
        $ test help

        # Show help for a command
        $ test help <command>
      "
    `);
  });

  it("keeps metadata tags intact across line wraps, renders arg types cleanly, and supports section overrides", async () => {
    const terminal = createMemoryTerminal({ columns: 80 });
    const app = cli({
      name: "acme",
      version: "2.0.0",
      notes: [
        "This is a deliberately long note line that should wrap cleanly inside narrow terminal widths without overflowing.",
      ],
      flags: {
        config: {
          type: String,
          short: "c",
          default: "acme.config.ts",
          env: "ACME_CONFIG",
          description: "Path to config file",
        },
      },
      commands: [
        command("deploy <env> [region]", {
          description: "Deploy application",
          args: {
            env: {
              type: Types.Enum("staging", "prod"),
              description: "Target environment",
            },
            region: { description: "Cloud region", default: "us-east-1" },
          },
          run() {},
        }),
        command("legacy", {
          deprecated: "use deploy instead",
          description: "Old helper",
          run() {},
        }),
      ],
    });

    await app.run(["--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "acme v2.0.0

      Usage:
        acme <command> [options]

      Commands:
        deploy    Deploy application
        legacy    Old helper  [deprecated: use deploy instead]
        version   Show version
        help      Show help for a command

      Options:
        -c, --config <string>   Path to config file  [default: acme.config.ts]
                                [env: ACME_CONFIG]
        -V, --version           Show version
        -h, --help              Show help

      Notes:
        This is a deliberately long note line that should wrap cleanly inside narrow
        terminal widths without overflowing.
      "
    `);

    terminal.clear();
    await app.run(["deploy", "--help"], { terminal });

    expect(terminal.stdoutText()).toMatchInlineSnapshot(`
      "acme deploy v2.0.0
      Deploy application

      Usage:
        acme deploy [options] <env> [region]

      Arguments:
        <env>                   Target environment  [staging|prod]
        [region]                Cloud region  [default: us-east-1]

      Options:
        -c, --config <string>   Path to config file  [default: acme.config.ts]
                                [env: ACME_CONFIG]
        -h, --help              Show help
      "
    `);

    const customTerm = createMemoryTerminal({ columns: 80 });
    const customCli = cli({
      name: "acme",
      version: "2.0.0",
      notes: ["Hidden note"],
      help: {
        sections: {
          header: (doc) => `=== ${doc.header.name} ===`,
          notes: () => undefined,
        },
      },
      commands: [command("ping", { description: "Ping server", run() {} })],
    });

    await customCli.run(["--help"], { terminal: customTerm });

    expect(customTerm.stdoutText()).toMatchInlineSnapshot(`
      "=== acme ===

      Usage:
        acme <command> [options]

      Commands:
        ping            Ping server
        version         Show version
        help            Show help for a command

      Options:
        -V, --version   Show version
        -h, --help      Show help
      "
    `);

    const nsTerm = createMemoryTerminal({ columns: 80 });
    const nsCli = cli({
      name: "firn",
      version: "1.0.0",
      commands: [
        group("Admin", [
          command("pr", {
            description: "Inspect and manage PR overlays",
          }),
          command("cache ls", {
            description: "List cache entries",
            run() {},
          }),
        ]),
      ],
    });

    await nsCli.run(["--help"], { terminal: nsTerm });

    expect(nsTerm.stdoutText()).toMatchInlineSnapshot(`
      "firn v1.0.0

      Usage:
        firn <command> [options]

      Admin:
        pr              Inspect and manage PR overlays
        cache

      Other Commands:
        version         Show version
        help            Show help for a command

      Options:
        -V, --version   Show version
        -h, --help      Show help
      "
    `);

    nsTerm.clear();
    const emptyNsRes = await nsCli.run(["pr"], { terminal: nsTerm });

    expect(emptyNsRes.ok).toBeTruthy();
    expect(nsTerm.stdoutText()).toMatchInlineSnapshot(`
      "firn pr v1.0.0
      Inspect and manage PR overlays

      Usage:
        firn pr [options]

      Options:
        -h, --help   Show help
      "
    `);
  });

  it("renders BigInt defaults safely, excludes hidden flags from constraint tags, and indents multi-line notes and example descriptions", async () => {
    const term = createMemoryTerminal({ columns: 80 });
    const app = cli({
      name: "acme",
      version: "1.0.0",
      commands: [
        command("run", {
          flags: [
            { limit: { type: (s: string) => BigInt(s), default: 10n } },
            exclusive(
              { json: Boolean },
              { secret: { type: Boolean, hidden: true } },
            ),
          ],
          examples: [["$ acme run --json", "Line one\nLine two"]],
          notes: ["First note line\nSecond note line"],
          run() {},
        }),
      ],
    });

    const res = await app.run(["run", "--help"], { terminal: term });

    expect(res.ok).toBeTruthy();
    expect(term.stdoutText()).toMatchInlineSnapshot(`
      "acme run v1.0.0

      Usage:
        acme run [options]

      Options:
            --limit <type>   [default: 10]
            --json

      Global Options:
        -h, --help           Show help

      Examples:
        # Line one
        # Line two
        $ acme run --json

      Notes:
        First note line
        Second note line
      "
    `);
  });
});
