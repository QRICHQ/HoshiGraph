import { expect, test } from '@playwright/test'
import { advanceUntil, leaveUmbrella, option, startAtUmbrellaChoice, takeUmbrella } from './game'

const endings = [
  {
    name: 'good',
    title: '约好了哦',
    choices: [takeUmbrella, '当然可以', '聊聊她总在看的那本书', '相信', '把伞借给她'],
  },
  {
    name: 'normal',
    title: '明天见',
    choices: [leaveUmbrella, '当然可以', '聊聊图书委员的工作', '相信', '一起去便利店躲雨'],
  },
  {
    name: 'bad',
    title: '没说出口的话',
    choices: [takeUmbrella, '我还有社团活动……', '聊聊图书委员的工作', '不太相信', '冒雨跑回家'],
  },
]

for (const ending of endings) {
  test(`reaches the ${ending.name} ending and returns to the title`, async ({ page }) => {
    await startAtUmbrellaChoice(page)
    for (const label of ending.choices) {
      const button = option(page, label)
      await advanceUntil(page, button)
      await button.click()
    }

    const screen = page.locator('.hg-ending')
    await advanceUntil(page, screen)
    await expect(screen.locator('.hg-ending-title')).toHaveText(ending.title)
    await screen.getByRole('button', { name: '返回标题' }).click()
    await expect(page.locator('.hg-title').getByRole('button', { name: '开始游戏' })).toBeVisible()
  })
}
