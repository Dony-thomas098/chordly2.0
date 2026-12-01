import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    pool: 'threads',
    exclude: ['e2e/**', 'node_modules/**', 'node_modules_*/**', '.next/**'],
  },
  resolve: {
    alias: [
      { find: /.*\.css$/, replacement: path.resolve(__dirname, 'tests/mock-css.ts') },
    ],
  },
});
