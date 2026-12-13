import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

function copyPdfJsAssetsPlugin() {
  return {
    name: 'copy-pdfjs-assets',
    closeBundle() {
      const rootDir = process.cwd();
      const outPdfDir = resolve(rootDir, 'hub/public/pdfjs');
      for (const sub of ['cmaps', 'standard_fonts']) {
        const src = resolve(rootDir, 'node_modules/pdfjs-dist', sub);
        if (existsSync(src)) {
          const dest = resolve(outPdfDir, sub);
          mkdirSync(dest, { recursive: true });
          cpSync(src, dest, { recursive: true, force: true });
        }
      }
    },
  };
}

export default defineConfig({
  root: 'hub/web',
  plugins: [copyPdfJsAssetsPlugin()],
  oxc: {
    jsx: {
      runtime: 'classic',
      pragma: 'h',
      pragmaFrag: 'Fragment',
    },
  },
  build: {
    outDir: '../public',
    emptyOutDir: true,
    minify: true,
    cssMinify: true,
    rollupOptions: {
      output: {
        chunkFileNames: 'assets/vendor-[name]-[hash].js',
      },
    },
  },
});
