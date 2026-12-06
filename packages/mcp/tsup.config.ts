import { defineConfig } from "tsup";

// One self-contained file: core is bundled in, so it is never published on its
// own. Runtime dependencies listed in package.json stay external.
export default defineConfig({
  entry: ["src/main.ts"],
  format: "esm",
  platform: "node",
  target: "node22",
  noExternal: ["@circom-lens/core"],
  clean: true,
  sourcemap: false,
  dts: false,
  splitting: false,
});
