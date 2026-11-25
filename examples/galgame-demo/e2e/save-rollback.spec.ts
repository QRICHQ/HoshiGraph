import { expect, test } from '@playwright/test'
import { gameCorner, leaveUmbrella, option, startAtUmbrellaChoice, takeUmbrella } from './game'

test('restores the umbrella choice from the first slot after a reload', async ({ page }) => {
  await startAtUmbrellaChoice(page)
  await page.locator('.hg-quickmenu').getByRole('button', { name: '存档' }).click()
  const firstSlot = page.locator('.hg-saveload .hg-slot').first()
  await firstSlot.click()
  await expect(firstSlot.locator('time')).toBeVisible()

  await page.reload()
  await page.locator('.hg-title').getByRole('button', { name: '读档' }).click()
  await firstSlot.click()
  await expect(page.locator('.hg-choice button')).toHaveText([takeUmbrella, leaveUmbrella])
  await expect(option(page, takeUmbrella)).toBeVisible()
})

test('rolls back with the wheel and plays the other umbrella branch', async ({ page }) => {
  await startAtUmbrellaChoice(page)
  await option(page, takeUmbrella).click()
  const textbox = page.locator('.hg-textbox')
  await expect(textbox).toContainText('有备无患嘛')
  await expect(textbox.locator('.hg-next')).toBeVisible()
  await page.locator('#game').click({ position: gameCorner })
  await expect(textbox).toContainText('书包一下子')

  const other = option(page, leaveUmbrella)
  await expect(async () => {
    if (!(await other.isVisible())) await page.mouse.wheel(0, -120)
    await expect(other).toBeVisible({ timeout: 350 })
  }).toPass({ timeout: 5_000 })
  await other.click()
  await expect(textbox).toContainText('十分之一的概率，不至于吧')
})
