import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/agent.ts"],
  format: ["esm", "cjs"],
  dts: false,
});
