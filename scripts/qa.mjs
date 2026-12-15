import { defineConfig } from 'vitest/config'

// Deterministic regression cases also run in CI. No GitHub or model access.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/qa/*.probe.ts'],
    retry: 0,
    maxWorkers: 4,
  },
})
