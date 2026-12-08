import { cli, command, verbosity } from "clerc";

import type { PlaygroundScenario } from "../.vitepress/playground/runtime.ts";

export const alignedOutput: PlaygroundScenario = {
  createCli: () =>
    cli({
      name: "acme",
      version: "2.0.0",
      use: [verbosity()],
      commands: [
        command("build", {
          description: "Preview aligned log levels, .line(), and Error chains",
          flags: {
            fail: { type: Boolean, description: "Log Error with cause chain" },
          },
          run({ flags, log }) {
            const step = log.step("Building targets");
            step.line("0001_bundle.mjs (12ms)");
            step.line("0002_types.d.mts (8ms)");

            log.info("Resolved config", { port: 3000, cache: true });
            log.child("db").child("migrate").debug("Query finished in 1.2ms");

            if (flags.fail) {
              log.error(
                new TypeError("Invalid port", {
                  cause: new Error("PORT env malformed"),
                }),
              );
            } else {
              log.success("All targets built.");
            }
          },
        }),
      ],
    }),
  presets: [{ cmd: "build -v" }, { cmd: "build --fail" }],
};

export const calloutBox: PlaygroundScenario = {
  createCli: () =>
    cli({
      name: "acme",
      version: "2.0.0",
      commands: [
        command("deploy", {
          description: "Preview log.box.* callout panels",
          flags: {
            confirm: { type: Boolean, description: "Execute real deploy" },
          },
          run({ flags, log }) {
            if (flags.confirm) {
              log.box.success("Deployment live", "Published v2.0.0 to prod.");
            } else {
              log.box.warn(
                "Dry run mode",
                "No remote changes were written.",
                `Pass ${log.theme.accent("--confirm")} to execute.`,
              );
            }
          },
        }),
      ],
    }),
  presets: [{ cmd: "deploy" }, { cmd: "deploy --confirm" }],
};

export const taskSpinner: PlaygroundScenario = {
  live: true,
  createCli: (live) =>
    cli({
      name: "acme",
      version: "2.0.0",
      use: [verbosity()],
      commands: [
        command("upload", {
          description:
            "Upload build artifacts with live animated ctx.log.task()",
          flags: {
            fail: { type: Boolean, description: "Simulate upload failure" },
          },
          async run({ flags, log }) {
            if (!live) {
              return;
            }
            await live.task(log, "Uploading artifacts...", async (s) => {
              await live.sleep(520);
              s.message("Compressing 14 chunks...");
              await live.sleep(560);
              s.message("Verifying sha256 checksums...");
              await live.sleep(520);
              if (flags.fail) {
                throw new Error("registry returned HTTP 503");
              }

              return "Uploaded 14 chunks in 420ms";
            });
          },
        }),
      ],
    }),
  presets: [{ cmd: "upload" }, { cmd: "upload --fail" }, { cmd: "upload -q" }],
};

export const manualSpinner: PlaygroundScenario = {
  createCli: () =>
    cli({
      name: "acme",
      version: "2.0.0",
      commands: [
        command("connect", {
          description: "Control spinner lifecycle manually",
          run() {},
        }),
      ],
    }),
  presets: [{ cmd: "connect" }],
  manualSpinner: {
    startText: "Connecting to cluster...",
    messages: [
      "Authenticating...",
      "Verifying TLS handshake...",
      "Syncing cluster state...",
    ],
    stopText: "Connected",
    cancelText: "Cancelled",
    errorText: "Connection refused",
  },
};

export const interactivePrompts: PlaygroundScenario = {
  live: true,
  createCli: (live) =>
    cli({
      name: "acme",
      version: "2.0.0",
      commands: [
        command("deploy", {
          description:
            "Interactive deploy wizard using select, multiselect, and confirm",
          async run({ log }) {
            if (!live) {
              return;
            }
            const env = await live.select({
              message: "Select target environment",
              options: [
                { value: "staging", label: "staging", hint: "us-east-1" },
                { value: "prod", label: "prod", hint: "multi-region" },
              ],
            });
            if (live.isCancel(env)) {
              log.warn("Deployment cancelled.");

              return;
            }

            const features = await live.multiselect({
              message: "Select deploy steps",
              options: [
                {
                  value: "cache",
                  label: "Warm edge cache",
                  hint: "recommended",
                },
                { value: "sourcemaps", label: "Upload source maps" },
                { value: "canary", label: "10% canary rollout" },
              ],
              initialValues: ["cache"],
            });
            if (live.isCancel(features)) {
              log.warn("Deployment cancelled.");

              return;
            }

            const confirmed = await live.confirm({
              message: `Deploy release to ${env}?`,
              initialValue: true,
            });
            if (live.isCancel(confirmed) || !confirmed) {
              log.warn("Deployment cancelled.");

              return;
            }

            await live.task(log, `Deploying to ${env}...`, async (s) => {
              await live.sleep(480);
              s.message(`Running steps: ${features.join(", ")}...`);
              await live.sleep(520);

              return `Deployed to ${env} (${features.length} steps)`;
            });
          },
        }),
        command("init", {
          description: "Project setup using text, autocomplete, and password",
          async run({ log }) {
            if (!live) {
              return;
            }
            const name = await live.text({
              message: "Project name",
              placeholder: "my-cli",
              validate: (val) =>
                /^[a-z0-9-]+$/.test(val.trim())
                  ? undefined
                  : "Use lowercase letters, digits, and hyphens only",
            });
            if (live.isCancel(name)) {
              log.warn("Init cancelled.");

              return;
            }

            const runtime = await live.autocomplete({
              message: "Target runtime",
              placeholder: "Type to filter...",
              options: [
                { value: "node", label: "Node.js 24", hint: "ESM native" },
                {
                  value: "cloudflare",
                  label: "Cloudflare Workers",
                  hint: "edge",
                },
                { value: "deno", label: "Deno 2", hint: "TypeScript native" },
                { value: "bun", label: "Bun", hint: "fast startup" },
              ],
            });
            if (live.isCancel(runtime)) {
              log.warn("Init cancelled.");

              return;
            }

            const token = await live.password({
              message: "Registry token",
              validate: (val) =>
                val.length >= 4 ? undefined : "Token must be at least 4 chars",
            });
            if (live.isCancel(token)) {
              log.warn("Init cancelled.");

              return;
            }

            log.success(
              `Initialized ${name} (${runtime})`,
              `token: ${token.length} chars`,
            );
          },
        }),
      ],
    }),
  presets: [{ cmd: "deploy" }, { cmd: "init" }],
};

export const logLevels: PlaygroundScenario = {
  createCli: () =>
    cli({
      name: "acme",
      version: "2.0.0",
      use: [verbosity()],
      commands: [
        command("inspect", {
          description: "Preview verbosity levels and raw output",
          flags: {
            json: { type: Boolean, description: "Print raw JSON payload" },
          },
          run({ flags, log }) {
            const config = { port: 3000, cache: true };
            if (flags.json) {
              log.raw(JSON.stringify(config, null, 2));

              return;
            }
            log.debug("Loaded acme.config.ts");
            log.info("Resolved config", config);
            log.success("Ready");
          },
        }),
      ],
    }),
  presets: [
    { cmd: "inspect -v" },
    { cmd: "inspect -q" },
    { cmd: "inspect --json" },
  ],
};
