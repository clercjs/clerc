import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createTestCli } from "@clerc/test-utils";
import { Types, command, exclusive, group } from "clerc";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildManPages,
  buildMarkdownDocs,
  generateManPages,
  generateMarkdownDocs,
  renderManPage,
  renderMarkdown,
  renderSingleMarkdown,
} from "../src";

function buildSampleCli() {
  const migrate = command("migrate", {
    aliases: "m",
    description: "Run database migrations",
    flags: {
      steps: {
        type: Types.Integer({ min: 1 }),
        short: "s",
        description: "Maximum migration steps",
      },
    },
    run() {},
  });

  const seed = command("seed", {
    description: "Seed development records",
    run() {},
  });

  const db = command("db", {
    description: "Database operations",
    commands: [migrate, seed],
    default: migrate,
  });

  const deploy = command("deploy <env> [region]", {
    aliases: ["d"],
    description: "Deploy service | handle .dot and 'quote and C:\\path",
    args: {
      env: {
        type: Types.Enum("staging", "prod"),
        env: "DEPLOY_ENV",
        description: "Target environment",
      },
      region: {
        default: "us-east-1",
        description: "Cloud region",
      },
    },
    flags: [
      {
        port: {
          type: Types.Integer({ min: 1, max: 65_535 }),
          short: "p",
          default: 3000,
          env: "PORT",
          description: "Server port",
        },
        cache: {
          type: Boolean,
          default: true,
          description: "Use build cache",
        },
        inspect: {
          type: Number,
          implicitValue: 9229,
          description: "Enable inspector",
        },
        legacy: {
          type: Boolean,
          deprecated: "use --port instead",
          description: "Legacy option",
        },
      },
      exclusive(
        { json: { type: Boolean, description: "Output JSON" } },
        { yaml: { type: Boolean, description: "Output YAML" } },
      ),
    ],
    examples: [
      ["$ acme deploy prod --port 8080", "Deploy to production"],
      "$ acme deploy staging --json",
    ],
    notes: [".leading-dot note", "Requires valid credentials."],
    run() {},
  });

  const hiddenCmd = command("internal-sync", {
    hidden: true,
    description: "Hidden plumbing",
    run() {},
  });

  return createTestCli({
    name: "acme",
    version: "2.0.0",
    description: "Acme deployment toolkit",
    flags: {
      token: {
        type: String,
        env: "ACME_TOKEN",
        description: "API token",
      },
    },
    commands: [group("Deployment", [deploy]), db, hiddenCmd],
  });
}

describe("@clerc/docgen", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("renders roff man(7) pages with escaping, environment, and see-also cross-references", async () => {
    const app = buildSampleCli();
    const pages = await buildManPages(app, {
      date: "2026-12-07",
      authors: ["Clerc Maintainers"],
      homepage: "https://clerc.so1ve.dev",
    });

    expect(pages.map((p) => p.filename)).toEqual([
      "acme.1",
      "acme-deploy.1",
      "acme-db.1",
      "acme-db-migrate.1",
      "acme-db-seed.1",
    ]);

    expect(pages[0].content).toMatchSnapshot("man: root");
    expect(pages[1].content).toMatchSnapshot("man: deploy");
    expect(pages[2].content).toMatchSnapshot("man: db");
  });

  it("renders multi-page and single-page Markdown docs with frontmatter, links, and table escaping", async () => {
    const app = buildSampleCli();
    const pages = await buildMarkdownDocs(app, {
      frontmatter: true,
      fileExtension: "",
    });

    expect(pages.map((p) => p.filename)).toEqual([
      "index",
      "deploy",
      "db",
      "db-migrate",
      "db-seed",
    ]);

    expect(pages[0].content).toMatchSnapshot("markdown: root");
    expect(pages[1].content).toMatchSnapshot("markdown: deploy");

    const single = await renderSingleMarkdown(app.buildModel(), {
      headingLevel: 2,
    });

    expect(single).toMatchSnapshot("markdown: single-page");
  });

  it("writes man and markdown files to disk and respects filter and unknown command errors", async () => {
    const app = buildSampleCli();
    const outDir = await mkdtemp(path.join(os.tmpdir(), "clerc-docgen-"));
    tempDirs.push(outDir);

    const manPaths = await generateManPages(app, path.join(outDir, "man"), {
      date: "2026-12-07",
      filter: (cmdPath) => cmdPath[0] !== "db",
    });

    expect(manPaths.map((p) => path.basename(p))).toEqual([
      "acme.1",
      "acme-deploy.1",
    ]);
    await expect(readFile(manPaths[0], "utf8")).resolves.not.toContain(
      "acme\\-db",
    );
    await expect(readFile(manPaths[1], "utf8")).resolves.toBe(
      await renderManPage(app, ["deploy"], { date: "2026-12-07" }),
    );

    const mdPaths = await generateMarkdownDocs(app, path.join(outDir, "md"), {
      frontmatter: (doc) => ({ title: doc.header.name, generated: true }),
    });

    expect(mdPaths.map((p) => path.basename(p))).toEqual([
      "index.md",
      "deploy.md",
      "db.md",
      "db-migrate.md",
      "db-seed.md",
    ]);
    await expect(readFile(mdPaths[0], "utf8")).resolves.toMatch(
      /^---\ntitle: "acme"\ngenerated: true\n---\n/,
    );

    const mdPages = await buildMarkdownDocs(app);

    await expect(renderMarkdown(app, ["deploy"])).resolves.toBe(
      mdPages[1].content,
    );

    await expect(renderManPage(app, ["missing"])).rejects.toThrow(
      'Command "missing" was not found in CLI "acme".',
    );
    await expect(renderMarkdown(app, ["missing"])).rejects.toThrow(
      'Command "missing" was not found in CLI "acme".',
    );
  });

  it("disambiguates filename and link collisions deterministically across markdown and man pages", async () => {
    const app = createTestCli({
      name: "acme",
      version: "1.0.0",
      commands: [
        command("index", { description: "Build search index", run() {} }),
        command("db", {
          description: "Database commands",
          commands: [
            command("migrate", { description: "Nested migrate", run() {} }),
          ],
        }),
        command("db-migrate", { description: "Flat migrate", run() {} }),
        command("db-migrate-2", {
          description: "Pre-existing suffixed command",
          run() {},
        }),
      ],
    });

    const mdPages = await buildMarkdownDocs(app);

    expect(mdPages.map((p) => p.filename)).toEqual([
      "index.md",
      "index-2.md",
      "db.md",
      "db-migrate.md",
      "db-migrate-3.md",
      "db-migrate-2.md",
    ]);
    expect(mdPages[0].content).toContain("[`index`](./index-2.md)");
    expect(mdPages[0].content).toContain("[`db-migrate`](./db-migrate-3.md)");
    expect(mdPages[0].content).toContain("[`db-migrate-2`](./db-migrate-2.md)");
    expect(mdPages[2].content).toContain("[`migrate`](./db-migrate.md)");

    const outDir = await mkdtemp(path.join(os.tmpdir(), "clerc-docgen-col-"));
    tempDirs.push(outDir);
    const writtenMd = await generateMarkdownDocs(app, path.join(outDir, "md"));

    expect(writtenMd).toHaveLength(6);
    await expect(
      readFile(path.join(outDir, "md", "index.md"), "utf8"),
    ).resolves.toContain("# `acme`");
    await expect(
      readFile(path.join(outDir, "md", "index-2.md"), "utf8"),
    ).resolves.toContain("# `acme index`");
    await expect(
      readFile(path.join(outDir, "md", "db-migrate.md"), "utf8"),
    ).resolves.toContain("# `acme db migrate`");
    await expect(
      readFile(path.join(outDir, "md", "db-migrate-3.md"), "utf8"),
    ).resolves.toContain("# `acme db-migrate`");

    const manPages = await buildManPages(app, { date: "2026-12-07" });

    expect(manPages.map((p) => p.filename)).toEqual([
      "acme.1",
      "acme-index.1",
      "acme-db.1",
      "acme-db-migrate.1",
      "acme-db-migrate-3.1",
      "acme-db-migrate-2.1",
    ]);
    expect(manPages[0].content).toContain("\\fBacme\\-db\\-migrate\\-3\\fR(1)");
    expect(manPages[2].content).toContain("\\fBacme\\-db\\-migrate\\fR(1)");
    await expect(
      renderManPage(app, ["db-migrate"], { date: "2026-12-07" }),
    ).resolves.toBe(manPages[4].content);
  });

  it("recomputes usage subcommand from filtered command groups", async () => {
    const solo = createTestCli({
      name: "solo",
      version: "1.0.0",
      description: "Single-command CLI",
      run() {},
    });

    const soloMd = await renderMarkdown(solo);

    expect(soloMd).toContain("```sh\nsolo [options]\n```");
    expect(soloMd).not.toContain("[command]");

    const soloMan = await renderManPage(solo, [], { date: "2026-12-07" });

    expect(soloMan).toContain("\\fBsolo\\fR [\\fIoptions\\fR]");
    expect(soloMan).not.toContain("[\\fIcommand\\fR]");

    const soloWithBuiltins = await renderMarkdown(solo, [], {
      includeBuiltins: true,
    });

    expect(soloWithBuiltins).toContain("```sh\nsolo [command] [options]\n```");

    const sample = buildSampleCli();
    const filteredRootMd = await renderMarkdown(sample, [], {
      filter: (cmdPath) => cmdPath.length === 0,
    });

    expect(filteredRootMd).toContain("```sh\nacme [options]\n```");
    expect(filteredRootMd).not.toContain("<command>");

    const filteredRootMan = await renderManPage(sample, [], {
      date: "2026-12-07",
      filter: (cmdPath) => cmdPath.length === 0,
    });

    expect(filteredRootMan).toContain("\\fBacme\\fR [\\fIoptions\\fR]");
    expect(filteredRootMan).not.toContain("<command>");
  });

  it("generates Unicode-aware deduplicated anchors and consistent heading levels in single-page Markdown", async () => {
    const app = createTestCli({
      name: "acme",
      commands: [
        command("部署", { description: "Primary deploy", run() {} }),
        command("部署二", { description: "Secondary deploy", run() {} }),
        command("db", {
          description: "Database",
          commands: [command("migrate", { run() {} })],
        }),
        command("db-migrate", { description: "Flat migrate", run() {} }),
      ],
    });

    const single = await renderSingleMarkdown(app);

    expect(single).toContain("[`部署`](#acme-部署)");
    expect(single).toContain("[`部署二`](#acme-部署二)");
    expect(single).toContain("[`migrate`](#acme-db-migrate)");
    expect(single).toContain("[`db-migrate`](#acme-db-migrate-1)");

    const noRoot = await renderSingleMarkdown(app, {
      headingLevel: 2,
      filter: (cmdPath) => cmdPath.length > 0,
    });

    expect(noRoot).toContain("## `acme 部署`");
    expect(noRoot).toContain("## `acme 部署二`");
    expect(noRoot).toContain("## `acme db`");
    expect(noRoot).not.toContain("### `acme 部署二`");

    await expect(
      renderSingleMarkdown(app, { filter: () => false }),
    ).resolves.toBe("");
  });

  it("guards roff man(7) output against backslash corruption and macro injection", async () => {
    const tricky = command("run", {
      description: "First line\n.SH INJECTED_DESC\n'quoted line",
      deprecated: "Use v2\n.SH INJECTED_DEP\n'bad",
      flags: {
        old: {
          type: Boolean,
          deprecated: "Replace me\n.SH INJECTED_OPT",
          description: "Legacy flag",
        },
      },
      examples: ["$ .acme run\n.fi\n.SH INJECTED_EXAMPLE\n'quoted\n.env"],
      run() {},
    });

    const app = createTestCli({
      name: ".acme",
      version: "1.0.0",
      description: "Dot CLI",
      commands: [group('C:\\path "quoted"\n.SH INJECTED_GROUP', [tricky])],
    });

    const rootMan = await renderManPage(app, [], {
      date: "2026-12-07",
      source: "C:\\path",
      manual: 'Manual "v2"\n.SH INJECTED_MANUAL',
    });

    expect(rootMan).toContain(
      '.TH ".ACME" "1" "2026\\-12\\-07" "C:\\(rspath" "Manual ""v2"" .SH INJECTED_MANUAL"',
    );
    expect(rootMan).toContain(".SH NAME\n\\&.acme \\- Dot CLI");
    expect(rootMan).toContain(
      '.SS "C:\\(rspath ""quoted"" .SH INJECTED_GROUP"',
    );
    expect(rootMan).not.toContain("\n.SH INJECTED_");

    const runMan = await renderManPage(app, ["run"], { date: "2026-12-07" });

    expect(runMan).toContain("\\&.SH INJECTED_DESC");
    expect(runMan).toContain("\\&'quoted line");
    expect(runMan).toContain("\\&.SH INJECTED_DEP");
    expect(runMan).toContain("\\&.SH INJECTED_OPT");
    expect(runMan).toContain(
      ".nf\n$ .acme run\n\\&.fi\n\\&.SH INJECTED_EXAMPLE\n\\&'quoted\n\\&.env\n.fi",
    );
    expect(runMan).not.toMatch(/^\.SH INJECTED_/m);
  });

  it("escapes GFM fences, inline code, table cells, multi-line notes, and YAML frontmatter safely", async () => {
    const app = createTestCli({
      name: "acme",
      commands: [
        command("a|b [arg]", {
          aliases: ["x|y", "``tick``"],
          description: "Line 1 with a\\|b\nLine 2",
          args: {
            arg: {
              default: "line1\nline2",
              description: "Arg with a\\|b\nsecond",
            },
          },
          flags: {
            old: {
              type: String,
              placeholder: "<a\nb|c>",
              deprecated: "use _new_ instead\nsecond line",
              description: "Pipe a\\|b and |",
            },
          },
          examples: [["echo ```\nhello\n```", "Fence breakout attempt"]],
          notes: ["First line\nSecond line\n\nFourth line"],
          run() {},
        }),
      ],
    });

    const rootMd = await renderMarkdown(app, [], {
      frontmatter: () => ({
        "title": "acme",
        "foo: bar": "colon key",
        "line1\nline2": 42,
        "true": "reserved key",
        "": "empty key",
        "nanVal": Number.NaN,
        "infVal": Number.POSITIVE_INFINITY,
        "negInfVal": Number.NEGATIVE_INFINITY,
        "omittedUndef": undefined,
        "omittedFn": () => {},
        "omittedSym": Symbol("x"),
      }),
    });

    expect(rootMd).toContain('title: "acme"');
    expect(rootMd).toContain('"foo: bar": "colon key"');
    expect(rootMd).toContain('"line1\\nline2": 42');
    expect(rootMd).toContain('"": "empty key"');
    expect(rootMd).toContain("nanVal: null");
    expect(rootMd).toContain("infVal: null");
    expect(rootMd).toContain("negInfVal: null");
    expect(rootMd).not.toContain("omittedUndef");
    expect(rootMd).not.toContain("omittedFn");
    expect(rootMd).not.toContain("omittedSym");
    expect(rootMd).toContain(
      "| `a\\|b` (`x\\|y`, ``` ``tick`` ```) | Line 1 with a\\\\\\|b<br>Line 2 |",
    );

    const cmdMd = await renderMarkdown(app, ["a|b"], {
      frontmatter: () => ({ onlyUndef: undefined }),
    });

    expect(cmdMd.startsWith("---")).toBeFalsy();
    expect(cmdMd).toContain(
      '| `[arg]` | — | `"line1\\nline2"` | — | Arg with a\\\\\\|b<br>second |',
    );
    expect(cmdMd).toContain(
      "| `--old <a b\\|c>` | Pipe a\\\\\\|b and \\| _deprecated: use \\_new\\_ instead<br>second line_ |",
    );
    expect(cmdMd).toContain("````sh\necho ```\nhello\n```\n````");
    expect(cmdMd).toContain("- First line\n  Second line\n\n  Fourth line");
  });
});
