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

/** Lettering a plaque in the user's own font: adding the file, filling a shape, and opening the project without the font. */

import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { getProject, placePendingAddAt, reloadWhenIdle, seedProject, selectFeatures, setPendingAddAnchor, startAddRectPlacement } from './helpers'

const STICK_FONT = `<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="Stick" horiz-adv-x="600">
  <font-face font-family="Stick Font" units-per-em="1000" cap-height="700"/>
  <glyph unicode="H" d="M100 0V700M500 0V700M100 350H500"/>
  <glyph unicode="T" d="M100 700H500M300 700V0"/>
  <glyph unicode="&amp;" d="M500 0L200 500L300 700L400 500L100 200L300 0L500 250"/>
</font></defs></svg>`

const shots = process.env.FV_SHOTS
const fontPath = process.env.FV_FONT ?? 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf'
const fontName = process.env.FV_FONT_NAME ?? 'Liberation Sans Bold'

interface TextData { text: string; font?: { name: string; glyphs: Record<string, unknown> }; box?: unknown }
interface Drawn {
  features: Array<{ id: string; definitionId: string }>
  featureDefinitions: Record<string, { text?: TextData | null }>
}

const drawn = async (page: Page) => (await getProject(page)) as unknown as Drawn
const textOf = (project: Drawn) => Object.values(project.featureDefinitions).find((definition) => definition.text)!.text!

async function shoot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}

async function openTextTool(page: Page) {
  await page.getByRole('button', { name: 'Choose feature shape', exact: true }).click()
  await page.getByRole('button', { name: 'Add feature text', exact: true }).click()
}

async function choose(page: Page, current: string, next: string) {
  const dialog = page.locator('.dialog--text')
  await dialog.locator('.ui-select__trigger', { hasText: current }).first().click()
  await dialog.getByRole('option', { name: next, exact: true }).click()
}

async function requestEdit(page: Page, id: string) {
  await page.evaluate(async (featureId) => {
    const w = window as unknown as {
      __pcImport: (path: string) => Promise<{
        useTextEditRequestStore: { getState: () => { requestTextEdit: (id: string) => void } }
      }>
    }
    const { useTextEditRequestStore } = await w.__pcImport('/src/store/textEditRequestStore.ts')
    useTextEditRequestStore.getState().requestTextEdit(featureId)
  }, id)
}

test('a plaque lettered in an added font opens anywhere', async ({ app }) => {
  const { page } = app
  const dialog = page.locator('.dialog--text')

  await startAddRectPlacement(page)
  await setPendingAddAnchor(page, 0.5, 0.5)
  await placePendingAddAt(page, 6.5, 3.5)
  await page.keyboard.press('Escape')
  const plaque = (await drawn(page)).features[0].id
  await selectFeatures(page, [plaque])

  await openTextTool(page)
  await dialog.getByRole('textbox', { name: 'Text' }).fill('The Old Mill House\nEst. 1987')
  const picking = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Add font file…' }).click()
  await (await picking).setFiles(fontPath)
  await expect(dialog.locator('.ui-select__label', { hasText: fontName })).toBeVisible()
  await choose(page, 'By letter height', 'Fill the selected shape')
  await expect(dialog.locator('.text-preview__box')).toBeVisible()
  await shoot(page, 'text-window')
  await dialog.getByRole('button', { name: 'Place text' }).click()

  // It landed on the plaque without another click.
  const placed = await drawn(page)
  expect(placed.features).toHaveLength(2)
  const stored = textOf(placed)
  expect(stored.text).toBe('The Old Mill House\nEst. 1987')
  expect(stored.font?.name).toBe(fontName)
  expect(Object.keys(stored.font!.glyphs)).toHaveLength(new Set('The Old Mill House Est. 1987').size)
  await shoot(page, 'text-placed')
  const id = placed.features[1].id

  // The font is still there after a restart, and gives the run new letters.
  await reloadWhenIdle(page)
  await seedProject(page, JSON.stringify(placed))
  await requestEdit(page, id)
  await dialog.getByRole('textbox', { name: 'Text' }).fill('Quartz Bay')
  await expect(dialog.getByText('Not in this font')).toHaveCount(0)

  // Without it, the project keeps its letters and says which new ones it lacks.
  await dialog.getByRole('button', { name: 'Remove font' }).click()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await reloadWhenIdle(page)
  await seedProject(page, JSON.stringify(placed))
  await requestEdit(page, id)
  await expect(dialog.locator('.ui-select__label', { hasText: fontName })).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Text' }).fill('Old Quill')
  await expect(dialog.getByText('Not in this font, so left out: Q')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Text' }).fill('Mill House')
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
  expect(textOf(await drawn(page)).text).toBe('Mill House')
})

test('letter spacing and lines work in a built-in font, and a bad font file is refused', async ({ app }) => {
  const { page } = app
  const dialog = page.locator('.dialog--text')
  await openTextTool(page)
  await choose(page, 'Skeleton', 'Outline')
  await expect(dialog.getByLabel('Line spacing (%)')).toHaveCount(0)
  await dialog.getByRole('textbox', { name: 'Text' }).fill('ONE\nTWO & 3')
  await dialog.getByLabel('Letter spacing (%)').fill('20')
  await expect(dialog.getByLabel('Line spacing (%)')).toBeVisible()
  await choose(page, 'Center', 'Left')

  // The font list can be searched.
  await dialog.locator('.ui-select__trigger', { hasText: 'Helvetiker Bold' }).click()
  await dialog.getByRole('searchbox', { name: 'Search fonts' }).fill('serif bold')
  await expect(dialog.getByRole('option')).toHaveCount(2)
  await dialog.getByRole('option', { name: 'Droid Serif Bold', exact: true }).click()
  await shoot(page, 'text-lines')

  const picking = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Add font file…' }).click()
  await (await picking).setFiles({ name: 'broken.ttf', mimeType: 'font/ttf', buffer: Buffer.from('not a font') })
  await expect(dialog.getByRole('alert')).toContainText('broken.ttf')
  await expect(dialog.locator('.ui-select__label', { hasText: 'Droid Serif Bold' })).toBeVisible()

  // An SVG font of strokes switches the run to single lines; "&" is an entity in the file.
  const again = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Add font file…' }).click()
  await (await again).setFiles({ name: 'stick-font.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(STICK_FONT) })
  await expect(dialog.locator('.ui-select__label', { hasText: 'Skeleton' })).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Text' }).fill('H&H')
  await expect(dialog.getByText('Not in this font')).toHaveCount(0)
  await expect(dialog.locator('.text-preview__skeleton')).toBeVisible()
})
