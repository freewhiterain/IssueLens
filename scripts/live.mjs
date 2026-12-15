import { defineConfig } from 'vitest/config'

// Opt-in only. The regular test configuration includes *.test.ts, never *.live.ts.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/search.live.ts'],
    testTimeout: 60_000,
    retry: 0,
    reporters: ['verbose'],
  },
})
