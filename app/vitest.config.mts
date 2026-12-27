import path from 'node:path';
import { defineConfig } from 'vitest/config';

/** Only our own logic: it runs without a phone. */
export default defineConfig({
  resolve: { alias: { '@web': path.resolve(import.meta.dirname, '../web/src'), '@': path.resolve(import.meta.dirname, 'src') } },
  test: { include: ['test/**/*.test.ts'], setupFiles: ['test/phone.ts'] },
});
