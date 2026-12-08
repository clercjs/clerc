import { cli, command } from "clerc";

import type { PlaygroundScenario } from "../.vitepress/playground/runtime.ts";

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
