import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/plugin.ts",
    "src/failure-snapshot.ts",
    "src/jsx-runtime.ts",
    "src/jsx-dev-runtime.ts",
    "src/shared-workers.ts",
  ],
});
