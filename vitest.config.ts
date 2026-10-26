import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // 工作区内的包直接从源码解析，测试前不需要先构建
    conditions: ['@hoshigraph/source'],
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'plugins/*/src/**/*.test.ts'],
  },
})
