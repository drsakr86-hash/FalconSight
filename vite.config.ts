import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';
import pkg from './package.json' with { type: 'json' };

// Everything is inlined into one HTML file, so the published page keeps working
// on GitHub Pages and when the file is downloaded and opened on a phone.
export default defineConfig({
  root: 'src',
  plugins: [viteSingleFile()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2021' },
  test: { root: '.', include: ['tests/**/*.test.ts'] },
});
