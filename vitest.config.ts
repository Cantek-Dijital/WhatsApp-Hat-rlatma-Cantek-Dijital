import 'dotenv/config';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths()],
  resolve: {
    alias: { 'server-only': path.resolve(__dirname, 'test/empty-module.ts') },
  },
  test: {
    environment: 'node',
    fileParallelism: false,
    globalSetup: ['test/setup-db.ts'],
    include: ['src/**/*.test.ts'],
    env: { DATABASE_URL: process.env.DATABASE_URL_TEST ?? '' },
  },
});
