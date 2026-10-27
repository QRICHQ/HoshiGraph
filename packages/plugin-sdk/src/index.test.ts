import { expect, it } from 'vitest'
import { defineCommand, defineGame, definePlugin } from './index'

it('定义辅助函数保留对象身份和推导字段', () => {
  const command = { body: 'none' as const }
  const plugin = { id: 'x', setup() {} }
  const game = { title: '游戏', lint: { HS4101: 'off' as const } }
  expect(defineCommand(command)).toBe(command)
  expect(definePlugin(plugin)).toBe(plugin)
  expect(defineGame(game)).toBe(game)
})
