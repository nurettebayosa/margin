import { defineConfig } from 'vitest/config';

// Live smoke tests talk to the real Agentboxd API; they run only with LIVE=1.
export default defineConfig({
  test: { exclude: ['node_modules/**', 'dist/**', ...(process.env.LIVE ? [] : ['scripts/**'])], testTimeout: 120_000 },
});
