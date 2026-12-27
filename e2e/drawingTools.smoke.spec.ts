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

/** Drawing a sign from scratch: star, text, layers, guidelines, distort, smooth, the outline check and SVG export. */

import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { getProject, placePendingAddAt, selectFeatures, setPendingAddAnchor, startAddRectPlacement } from './helpers'
import { openImportDialog } from './importGeometry.helpers'

const PANEL = '.canvas-workflow-panel--drawing'
const shots = process.env.FV_SHOTS

interface Feature { id: string; name: string; layerId?: string; visible: boolean; definitionId: string }
interface Drawn {
  features: Feature[]
  featureDefinitions: Record<string, { kind: string; profile: { segments: unknown[] } }>
  layers?: Array<{ id: string; name: string }>
  guidelines?: Array<{ axis: string; position: number }>
}

const drawn = async (page: Page) => (await getProject(page)) as unknown as Drawn

async function shoot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}

async function openTool(page: Page, name: string) {
  await page.getByRole('button', { name: 'Drawing tools', exact: true }).click()
  await page.getByRole('button', { name, exact: true }).last().click()
}

test('a sign drawn from scratch keeps its layers through SVG export and import', async ({ app, ui }) => {
  const { page } = app
  const panel = page.locator(PANEL)

  await openTool(page, 'Layers')
  await panel.getByRole('button', { name: 'Add layer' }).click()
  await panel.getByLabel('Layer name').fill('Border')
  await panel.getByLabel('Layer name').press('Enter')
  await startAddRectPlacement(page)
  await setPendingAddAnchor(page, 0.5, 0.5)
  await placePendingAddAt(page, 5.5, 3.5)
  await page.keyboard.press('Escape')
  await panel.getByRole('button', { name: 'Add layer' }).click()
  await panel.getByLabel('Layer name').last().fill('Lettering')
  await panel.getByLabel('Layer name').last().press('Enter')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()

  // The star is a shape of its own in the shape menu.
  const canvas = page.locator('canvas.sketch-canvas')
  const box = (await canvas.boundingBox())!
  await page.getByRole('button', { name: 'Choose feature shape', exact: true }).click()
  await page.getByRole('button', { name: 'Add feature star', exact: true }).click()
  await expect(page.locator('.canvas-workflow-panel').getByText('Inner radius (%)')).toBeVisible()
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } })
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 70)
  await shoot(page, 'star')
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 - 70 } })
  await page.keyboard.press('Escape')
  let project = await drawn(page)
  expect(project.features).toHaveLength(2)
  expect(project.features[1].layerId).toBe(project.layers![1].id)
  const star = project.features[1]

  await openTool(page, 'Guidelines')
  await panel.getByRole('button', { name: 'Add vertical' }).click()
  await panel.getByRole('button', { name: 'Add horizontal' }).click()
  const before = (await drawn(page)).guidelines![0].position
  const guide = page.locator('.drawing-overlay__guide--x .drawing-overlay__guide-line')
  const guideBox = (await guide.boundingBox())!
  await page.mouse.move(guideBox.x + guideBox.width / 2, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(guideBox.x - 60, box.y + 210, { steps: 4 })
  await shoot(page, 'guidelines')
  await page.mouse.up()
  expect((await drawn(page)).guidelines![0].position).not.toBe(before)
  await panel.getByRole('button', { name: 'Close', exact: true }).click()

  // Distort, with a corner pulled by hand; the star becomes a plain outline.
  await selectFeatures(page, [star.id])
  await openTool(page, 'Distort')
  const preview = page.getByTestId('drawing-preview')
  const plain = await preview.getAttribute('d')
  const corner = page.getByRole('button', { name: 'Corner 1', exact: true })
  const cornerBox = (await corner.boundingBox())!
  await page.mouse.move(cornerBox.x + cornerBox.width / 2, cornerBox.y + cornerBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(cornerBox.x - 30, cornerBox.y - 20, { steps: 4 })
  await page.mouse.up()
  await expect(preview).not.toHaveAttribute('d', plain!)
  await shoot(page, 'distort')
  await panel.getByRole('button', { name: /^Apply/ }).click()
  await expect(panel).toHaveCount(0)
  project = await drawn(page)
  expect(project.features.map((feature) => feature.id)).toContain(star.id)
  expect(project.featureDefinitions[project.features.find((feature) => feature.id === star.id)!.definitionId].kind).not.toBe('canned')

  await openTool(page, 'Smooth outlines')
  await expect(panel).toContainText(/\d+ pieces become \d+/)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  expect((await drawn(page)).features).toHaveLength(2)

  await selectFeatures(page, [])
  await openTool(page, 'Check outlines')
  await expect(panel.getByRole('status')).toHaveText('No problems found.')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()

  await ui.toolbar.exportModelButton(page).click()
  const dialog = page.locator('.dialog').last()
  await dialog.locator('.ui-select__trigger').first().click()
  await page.getByRole('option', { name: /SVG/ }).click()
  // Without the native save dialog the file arrives as a download.
  await page.evaluate(() => { Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }) })
  const download = page.waitForEvent('download')
  await dialog.locator('.dialog-footer .btn-primary').click()
  const svg = await readFile((await (await download).path())!, 'utf8')
  expect(svg).toContain('inkscape:label="Border"')
  expect(svg).toContain('inkscape:label="Lettering"')

  const importing = await openImportDialog(page)
  await importing.locator('input[type="file"]').setInputFiles({ name: 'sign.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
  await importing.locator('.dialog-footer .btn-primary').click()
  await expect(importing).not.toBeVisible()
  project = await drawn(page)
  expect(project.layers).toHaveLength(2)
  expect(project.features.filter((feature) => feature.layerId === project.layers![0].id)).toHaveLength(2)
})
