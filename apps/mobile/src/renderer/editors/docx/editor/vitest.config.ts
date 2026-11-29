import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/renderer/editors/docx/editor/*.test.ts'],
  },
})
