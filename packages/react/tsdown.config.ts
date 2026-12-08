import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/pure.ts", "src/dont-cleanup-after-each.ts"],
  format: { esm: {}, cjs: { dts: false } },
});
