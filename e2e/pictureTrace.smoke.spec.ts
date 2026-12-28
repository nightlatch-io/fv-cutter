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

/** Tracing a picture into cutting lines through the real Import geometry dialog. */

import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { getProject } from './helpers'
import { openImportDialog } from './importGeometry.helpers'
import { pngFile } from '../src/test/pngFixtures'
import { tiffFile } from '../src/test/tiffFixtures'

/** A dark ring, 8-bit like any drawing. */
const RING = Buffer.from(pngFile({
  width: 120, height: 80, bitDepth: 8, colorType: 0,
  pixel: (x, y) => {
    const r = Math.hypot(x - 60, y - 40)
    return [r < 30 && r > 15 ? 20 : 240]
  },
}))

function operations(project: Record<string, unknown>): Array<string | undefined> {
  const features = project.features as Array<{ definitionId: string }>
  const definitions = project.featureDefinitions as Record<string, { operation?: string }>
  return features.map((feature) => definitions[feature.definitionId]?.operation)
}

test('a picture is traced into shapes with their holes, in a folder named after it', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'ring.png', mimeType: 'image/png', buffer: RING })
  await expect(dialog.locator('[data-testid="import-picture-use"]')).toHaveValue('trace')
  await expect(dialog.locator('[data-testid="trace-summary"]')).toContainText('2 shapes')
  await dialog.locator('[data-testid="trace-width"]').fill('6')
  await expect(dialog.locator('[data-testid="trace-summary"]')).toContainText('6 × 4 in')
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()

  const project = await getProject(app.page)
  expect(operations(project)).toEqual(['subtract', 'add'])
  expect((project.featureFolders as Array<{ name: string }>).map((folder) => folder.name)).toEqual(['ring'])
})

test('settings change the trace, and a trace without shapes is refused', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'ring.png', mimeType: 'image/png', buffer: RING })
  const summary = dialog.locator('[data-testid="trace-summary"]')
  await expect(summary).toContainText('2 shapes')
  // Light areas: the background with its opening, and the middle of the ring.
  await dialog.getByRole('checkbox', { name: 'Trace the light areas' }).check()
  await expect(summary).toContainText('3 shapes')
  await dialog.getByRole('checkbox', { name: 'Trace the light areas' }).uncheck()

  await dialog.locator('[data-testid="trace-smallest"]').fill('500')
  await expect(summary).toContainText('No shapes found')
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog.locator('.cam-field-message')).toContainText('No shapes found')

  await dialog.locator('[data-testid="trace-smallest"]').fill('0')
  await dialog.locator('[data-testid="trace-use"]').selectOption('lines')
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()
  expect(operations(await getProject(app.page))).toEqual(['line', 'line'])
})

test('strokes are traced as single open lines, from a TIF', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  // A cross drawn with a six pixel pen.
  const cross = tiffFile({
    width: 120, height: 80, bitDepth: 8, photometric: 1,
    pixel: (x, y) => [(Math.abs(y - 40) < 3 && x > 20 && x < 100) || (Math.abs(x - 60) < 3 && y > 10 && y < 70) ? 20 : 240],
  })
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'cross.tif', mimeType: 'image/tiff', buffer: Buffer.from(cross) })
  await dialog.locator('[data-testid="trace-mode"]').selectOption('centerlines')
  await expect(dialog.locator('[data-testid="trace-summary"]')).toContainText('2 lines')
  await expect(dialog.locator('[data-testid="trace-use"]')).toHaveCount(0)
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()
  expect(operations(await getProject(app.page))).toEqual(['line', 'line'])
})

/** A 120 by 80 picture made by the browser: a red square and a blue square on nothing. */
async function transparentWebp(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 120
    canvas.height = 80
    const context = canvas.getContext('2d')
    if (!context) throw new Error('no canvas')
    context.fillStyle = 'rgb(200, 30, 30)'
    context.fillRect(15, 20, 40, 40)
    context.fillStyle = 'rgb(30, 60, 200)'
    context.fillRect(70, 20, 40, 40)
    return canvas.toDataURL('image/webp', 1)
  })
  return Buffer.from(data.split(',')[1], 'base64')
}

test('colors are traced into folders of their own, and can be left out or cropped away', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'flag.webp', mimeType: 'image/webp', buffer: await transparentWebp(app.page) })
  const summary = dialog.locator('[data-testid="trace-summary"]')
  const colors = dialog.locator('.picture-trace__color')
  await dialog.locator('[data-testid="trace-mode"]').selectOption('colors')
  await expect(summary).toContainText('2 shapes')
  await expect(colors).toHaveCount(2)
  await colors.first().click()
  await expect(summary).toContainText('1 shapes')
  await colors.first().click()
  await expect(summary).toContainText('2 shapes')

  // Joined, both squares are one color with one name.
  const join = dialog.locator('[data-testid^="trace-join-"]').first()
  await join.selectOption({ index: 1 })
  await expect(colors.first().locator('input')).toBeDisabled()
  await expect(summary).toContainText('2 shapes')
  await colors.nth(1).click()
  await expect(summary).not.toContainText('2 shapes')
  await colors.nth(1).click()
  await join.selectOption({ index: 0 })
  await expect(summary).toContainText('2 shapes')

  // Drag over the right half of the picture, then bring the rest back.
  const preview = dialog.locator('[data-testid="trace-preview"]')
  await preview.scrollIntoViewIfNeeded()
  const picture = await preview.locator('image').boundingBox()
  if (!picture) throw new Error('no picture')
  await app.page.mouse.move(picture.x + picture.width * 0.52, picture.y + 2)
  await app.page.mouse.down()
  await app.page.mouse.move(picture.x + picture.width - 1, picture.y + picture.height - 1, { steps: 4 })
  await app.page.mouse.up()
  await expect(summary).toContainText('1 shapes')
  await dialog.locator('[data-testid="trace-uncrop"]').click()
  await expect(summary).toContainText('2 shapes')

  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()
  const project = await getProject(app.page)
  expect(operations(project)).toEqual(['subtract', 'subtract'])
  const folders = (project.featureFolders as Array<{ name: string }>).map((folder) => folder.name)
  expect(folders).toHaveLength(2)
  for (const folder of folders) expect(folder).toMatch(/^flag #[0-9a-f]{6}$/)
})
