import { defineConfig } from "tsup";

// The action runs from the repository, so its bundle is committed and must be
// self-contained: everything, core included, is inlined into dist/index.js.
export default defineConfig({
  entry: { index: "src/main.ts" },
  format: "esm",
  platform: "node",
  target: "node22",
  noExternal: [/.*/],
  clean: true,
  sourcemap: false,
  dts: false,
  splitting: false,
});
