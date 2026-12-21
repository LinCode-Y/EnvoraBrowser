import { build } from "vite";
import vue from "@vitejs/plugin-vue";
import { chineseTextTransform } from "./chinese-text-transform.mjs";
await build({
  configFile: false,
  root: "renderer",
  base: "./",
  plugins: [vue({ template: { compilerOptions: { nodeTransforms: [chineseTextTransform] } } })],
  build: { outDir: "../dist", emptyOutDir: true },
});
