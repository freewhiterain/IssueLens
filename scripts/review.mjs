import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/review.live.ts'],
    testTimeout: 35_000,
    retry: 0,
    reporters: ['verbose'],
  },
})
