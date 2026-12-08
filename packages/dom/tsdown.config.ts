import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/internal.ts"],
  // packages/dom has hundreds of DOM class methods without explicit return types, so keep tsgo here.
  dts: { generator: "tsgo" },
});
