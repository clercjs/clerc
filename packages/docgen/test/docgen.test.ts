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
});
