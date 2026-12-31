import { defineConfig } from 'vitest/config';
import { reactCompiler } from './vite.config';

export default defineConfig({
  // The build compiles components, which can change when they render, so the tests do too.
  plugins: [reactCompiler],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'cli/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: ['src/**/*.performance.test.ts'],
  },
});
