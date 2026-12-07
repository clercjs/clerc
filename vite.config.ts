import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    disableConsoleIntercept: true,
    testTimeout: 30_000,
    exclude: [...configDefaults.exclude, "**/.devenv/**"],
    coverage: {
      provider: "istanbul",
    },
  },
});
