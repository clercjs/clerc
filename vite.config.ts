import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    disableConsoleIntercept: true,
    exclude: [...configDefaults.exclude, "**/.devenv/**"],
    coverage: {
      provider: "istanbul",
    },
  },
});
