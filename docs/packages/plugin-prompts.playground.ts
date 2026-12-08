import { Types, cli, command, middleware } from "clerc";

import type { PlaygroundScenario } from "../.vitepress/playground/runtime.ts";

export const fallbackPrompts: PlaygroundScenario = {
  live: true,
  createCli: (live) => {
    const promptMissing = middleware({
      async resolve(ctx) {
        if (
          !live ||
          (ctx.missing.args.length === 0 && ctx.missing.flags.length === 0)
        ) {
          return;
        }
        const args: Record<string, unknown> = {};
        const flags: Record<string, unknown> = {};

        for (const arg of ctx.missing.args) {
          const schema = arg.toJsonSchema();
          const enumVals = Array.isArray(schema.enum)
            ? (schema.enum as string[])
            : undefined;
          const val = enumVals
            ? await live.select({
                message: arg.description ?? `Enter ${arg.rawName}`,
                options: enumVals.map((v) => ({ value: v, label: v })),
              })
            : await live.text({
                message: arg.description ?? `Enter ${arg.rawName}`,
                validate: async (raw) => {
                  const res = await ctx.validateArg(arg.name, raw);

                  return res.ok ? undefined : res.message;
                },
              });
          if (live.isCancel(val)) {
            ctx.exit(130);
          }
          args[arg.name] = val;
        }

        for (const flag of ctx.missing.flags) {
          const isSecret =
            typeof flag.meta?.prompt === "object" &&
            flag.meta.prompt !== null &&
            "password" in flag.meta.prompt &&
            Boolean(flag.meta.prompt.password);
          async function validate(raw: string) {
            const res = await ctx.validateFlag(flag.name, raw);

            return res.ok ? undefined : res.message;
          }
          const val = isSecret
            ? await live.password({
                message: flag.description ?? `Enter ${flag.target}`,
                validate,
              })
            : await live.text({
                message: flag.description ?? `Enter ${flag.target}`,
                placeholder: flag.name === "port" ? "8080" : undefined,
                validate,
              });
          if (live.isCancel(val)) {
            ctx.exit(130);
          }
          flags[flag.name] = val;
        }

        return { args, flags };
      },
    });

    return cli({
      name: "acme",
      version: "2.0.0",
      use: [promptMissing],
      commands: [
        command("deploy <env>", {
          description:
            "Deploy service (prompts when required inputs are omitted)",
          args: {
            env: {
              type: Types.Enum("staging", "prod"),
              description: "Target environment",
            },
          },
          flags: {
            port: {
              type: Types.Integer({ min: 1, max: 65_535 }),
              required: true,
              description: "Server port",
            },
            token: {
              type: String,
              required: true,
              description: "API token",
              meta: { prompt: { password: true } },
            },
          },
          run({ args, flags, log }) {
            log.success(
              `Deploying to ${args.env} on port ${flags.port}`,
              `token: ${flags.token.length} chars`,
            );
          },
        }),
      ],
    });
  },
  presets: [
    { cmd: "deploy" },
    { cmd: "deploy prod --port 8080 --token s3cr3t" },
  ],
};
