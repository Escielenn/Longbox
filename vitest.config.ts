import { defineConfig } from 'vitest/config';
import { unrarWithoutEval } from './build/unrarWithoutEval.ts';

export default defineConfig({
  // Run the archive tests against the same CSP-safe unrar glue the app ships.
  plugins: [unrarWithoutEval()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'supabase/**/*.test.ts'],
    server: { deps: { inline: ['node-unrar-js'] } },
  },
});
