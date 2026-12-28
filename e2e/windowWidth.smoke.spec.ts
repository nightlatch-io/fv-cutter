/**
 * Copyright 2026 Franja (Frank) Povazanj
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */


/** The installed app opens 1280 pixels wide: the toolbar and the right panel have to fit in that. */

import { test, expect } from './fixtures'
import { placePendingAddAt, setPendingAddAnchor, startAddRectPlacement } from './helpers'

test('toolbar and panels fit the window the app opens in', async ({ app }) => {
  const { page } = app
  await page.setViewportSize({ width: 1280, height: 775 })
  // The unsaved mark is the wider one.
  await startAddRectPlacement(page)
  await setPendingAddAnchor(page, 1, 1)
  await placePendingAddAt(page, 2, 2)
  await expect(page.locator('.toolbar-save-state--dirty')).toBeVisible()
  for (const part of ['.app-toolbar', '.toolbar-group--appearance', '.panel-right']) {
    const box = (await page.locator(part).first().boundingBox())!
    expect(box.x + box.width, part).toBeLessThanOrEqual(1280)
  }
  const stock = (await page.locator('.statusbar-stock-dimensions').boundingBox())!
  const toggles = (await page.locator('.statusbar-visibility').boundingBox())!
  const text = await page.locator('.statusbar-stock-dimensions').evaluate((button) => button.scrollWidth)
  expect(text, 'the stock size is not squeezed').toBeLessThanOrEqual(Math.ceil(stock.width))
  expect(stock.x + stock.width).toBeLessThanOrEqual(toggles.x)
})
