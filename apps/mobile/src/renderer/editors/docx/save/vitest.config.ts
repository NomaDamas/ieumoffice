import { defineConfig } from 'vitest/config'
import mobile from '../../../../../vitest.config'

export default defineConfig({
  ...mobile,
  test: { ...mobile.test, include: ['src/renderer/editors/docx/save/**/*.test.ts'] },
})
