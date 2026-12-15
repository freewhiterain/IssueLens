import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { environment: 'node', include: ['tests/unit/ai.local.ts'], retry: 0, reporters: ['verbose'] },
})
