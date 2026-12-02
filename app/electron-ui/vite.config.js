import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { chineseTextTransform } from './scripts/chinese-text-transform.mjs';
export default defineConfig({ root: 'renderer', base: './', plugins: [vue({ template: { compilerOptions: { nodeTransforms: [chineseTextTransform] } } })], build: { outDir: '../dist', emptyOutDir: true } });
