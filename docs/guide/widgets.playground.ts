import { cli, command, verbosity } from "clerc";

import type { PlaygroundScenario } from "../.vitepress/playground/runtime.ts";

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
