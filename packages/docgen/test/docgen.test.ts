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

    const rootPage = pages[0].content;

    expect(rootPage).toContain(
      '.TH "ACME" "1" "2026\\-12\\-07" "acme v2.0.0" "User Commands"',
    );
    expect(rootPage).toContain(".SH NAME\nacme \\- Acme deployment toolkit");
    expect(rootPage).toContain(".SH COMMANDS");
    expect(rootPage).toContain(".SS Deployment");
    expect(rootPage).toContain(".SH SEE ALSO");
    expect(rootPage).toContain("\\fBacme\\-deploy\\fR(1)");
    expect(rootPage).toContain("\\fBacme\\-db\\fR(1)");
    expect(rootPage).not.toContain("internal\\-sync");
    expect(rootPage).not.toContain("acme\\-help");

    const deployPage = pages[1].content;

    expect(deployPage).toContain('.TH "ACME\\-DEPLOY" "1"');
    expect(deployPage).toContain("C:\\\\path");
    expect(deployPage).toContain("\\&.leading\\-dot note");
    expect(deployPage).toContain(".SH ARGUMENTS");
    expect(deployPage).toContain("\\fI<env>\\fR");
    expect(deployPage).toContain("\\fB\\-p, \\-\\-port <1..65535>\\fR");
    expect(deployPage).toContain("\\fB\\-\\-no\\-cache\\fR");
    expect(deployPage).toContain("\\fB\\-\\-inspect[=<number>]\\fR");
    expect(deployPage).toContain("conflicts: \\-\\-yaml");
    expect(deployPage).toContain("deprecated: use \\-\\-port instead");
    expect(deployPage).toContain(".SH GLOBAL OPTIONS");
    expect(deployPage).toContain(".SH ENVIRONMENT");
    expect(deployPage).toContain("\\fBDEPLOY_ENV\\fR");
    expect(deployPage).toContain("\\fBPORT\\fR");
    expect(deployPage).toContain("\\fBACME_TOKEN\\fR");
    expect(deployPage).toContain(".SH EXAMPLES");
    expect(deployPage).toContain(".SH NOTES");
    expect(deployPage).toContain(".SH AUTHORS");
    expect(deployPage).toContain("\\fBacme\\fR(1)");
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

    const rootMd = pages[0].content;

    expect(rootMd).toMatch(
      /^---\ntitle: "acme"\ndescription: "Acme deployment toolkit"\n---/,
    );
    expect(rootMd).toContain("[`deploy`](./deploy)");
    expect(rootMd).toContain("[`db`](./db)");
    expect(rootMd).toContain("Deploy service \\| handle");
    expect(rootMd).not.toContain("internal-sync");
    expect(rootMd).not.toContain("`help`");

    const deployMd = pages[1].content;

    expect(deployMd).toContain("# `acme deploy`");
    expect(deployMd).toContain("Deploy service | handle");
    expect(deployMd).toContain(
      "| `<env>` | `staging\\|prod` | — | `DEPLOY_ENV` | Target environment |",
    );
    expect(deployMd).toContain("`-p, --port <1..65535>`");
    expect(deployMd).toContain("`--no-cache`");
    expect(deployMd).toContain("`--inspect[=<number>]`");
    expect(deployMd).toContain("conflicts: --yaml");
    expect(deployMd).toContain("## Global Options");
    expect(deployMd).toContain("## Examples");
    expect(deployMd).toContain("## Notes");

    const single = await renderSingleMarkdown(app.buildModel(), {
      headingLevel: 2,
    });

    expect(single).toContain("## `acme`");
    expect(single).toContain("### `acme deploy`");
    expect(single).toContain("[`deploy`](#acme-deploy)");
    expect(single).toContain("[`migrate`](#acme-db-migrate)");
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
    await expect(readFile(manPaths[1], "utf8")).resolves.toContain(
      '.TH "ACME\\-DEPLOY"',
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
    await expect(readFile(mdPaths[0], "utf8")).resolves.toContain(
      "generated: true",
    );

    const singleDeployMan = await renderManPage(app, ["deploy"], {
      date: "2026-12-07",
    });

    expect(singleDeployMan).toContain('.TH "ACME\\-DEPLOY"');

    const singleDeployMd = await renderMarkdown(app, ["deploy"]);

    expect(singleDeployMd).toContain("# `acme deploy`");

    await expect(renderManPage(app, ["missing"])).rejects.toThrow(
      'Command "missing" was not found in CLI "acme".',
    );
    await expect(renderMarkdown(app, ["missing"])).rejects.toThrow(
      'Command "missing" was not found in CLI "acme".',
    );
  });
});
