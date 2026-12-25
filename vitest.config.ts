import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['web/test/**/*.test.{ts,tsx}'], testTimeout: 20_000 } });
