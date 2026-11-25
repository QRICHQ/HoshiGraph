import { expect, type Locator, type Page } from '@playwright/test'

export const takeUmbrella = '带上折叠伞'
export const leaveUmbrella = '不用了，天气预报说是晴天'

// The top-left corner stays clear of choices, the textbox and the quick menu.
export const gameCorner = { x: 12, y: 12 }

export function option(page: Page, name: string): Locator {
  return page.locator('.hg-choice').getByRole('button', { name, exact: true })
}

export async function advanceUntil(page: Page, target: Locator): Promise<void> {
  const game = page.locator('#game')
  for (let clicks = 0; clicks < 160; clicks++) {
    if (await target.isVisible()) return
    await game.click({ position: gameCorner, delay: 35 })
  }
  await expect(target, 'Expected to reach the next story prompt within 160 clicks').toBeVisible()
}

export async function startAtUmbrellaChoice(page: Page): Promise<void> {
  await page.goto('./')
  await page.getByRole('button', { name: '开始游戏', exact: true }).click()
  await page.locator('.hg-input').getByRole('button', { name: '确定' }).click()
  await advanceUntil(page, option(page, takeUmbrella))
}
