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


/** The outline tools in the drawing menu: scissors, corners, boundary, cutting along a shape, texture, freehand, aligning, measuring, and text that stays text. */

import type { Locator, Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { getProject, placePendingAddAt, selectFeatures, setPendingAddAnchor, startAddRectPlacement } from './helpers'

const PANEL = '.canvas-workflow-panel--drawing'
const shots = process.env.FV_SHOTS

interface Drawn {
  features: Array<{ id: string; name: string; definitionId: string }>
  featureDefinitions: Record<string, { kind: string; operation: string; text?: { text: string; reshape?: unknown[] } | null; profile: { closed: boolean; segments: Array<{ type: string }> } }>
}
const drawn = async (page: Page) => (await getProject(page)) as unknown as Drawn
const profileOf = (project: Drawn, index: number) => project.featureDefinitions[project.features[index].definitionId].profile

async function shoot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}
async function openTool(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Drawing tools', exact: true }).click()
  await page.getByRole('button', { name, exact: true }).last().click()
  return page.locator(PANEL)
}
async function rect(page: Page, x1: number, y1: number, x2: number, y2: number) {
  await startAddRectPlacement(page)
  await setPendingAddAnchor(page, x1, y1)
  await placePendingAddAt(page, x2, y2)
  await page.keyboard.press('Escape')
}
const apply = (panel: Locator) => panel.getByRole('button', { name: /^Apply/ }).click()

test('outlines are cut, rounded, surrounded and filled', async ({ app }) => {
  const { page } = app
  await rect(page, 1, 1, 4, 3)
  await rect(page, 3, 2, 5, 3.5)
  let project = await drawn(page)
  const [first, second] = project.features.map(({ id }) => id)

  // Scissors: the pointer marks the stretch, a click takes it away.
  await selectFeatures(page, [])
  let panel = await openTool(page, 'Scissors')
  const surface = page.getByTestId('drawing-surface')
  const box = (await surface.boundingBox())!
  const mark = page.getByTestId('drawing-trim')
  let hit: { x: number; y: number } | null = null
  for (let y = box.y + 40; y < box.y + box.height - 40 && !hit; y += 12) {
    await page.mouse.move(box.x + box.width / 2, y)
    if (await mark.count()) hit = { x: box.x + box.width / 2, y }
  }
  expect(hit).not.toBeNull()
  await shoot(page, 'scissors')
  await page.mouse.click(hit!.x, hit!.y)
  await expect.poll(async () => (await drawn(page)).features.some((_, index) => !profileOf(project, index).closed) || (await drawn(page)) !== project).toBe(true)
  project = await drawn(page)
  expect(project.features.map((_, index) => profileOf(project, index).closed)).toContain(false)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await page.keyboard.press('Control+z')
  project = await drawn(page)
  expect(project.features.map((_, index) => profileOf(project, index).closed)).toEqual([true, true])

  await selectFeatures(page, [first])
  panel = await openTool(page, 'Corners')
  await panel.getByLabel('Style').selectOption('dogbone')
  await expect(panel).toContainText('Corners changed: 4')
  await shoot(page, 'corners')
  await apply(panel)
  project = await drawn(page)
  expect(profileOf(project, 0).segments.filter(({ type }) => type === 'arc')).toHaveLength(4)

  await selectFeatures(page, [first, second])
  panel = await openTool(page, 'Clear inside or outside a shape')
  await panel.getByLabel('Keep what is').selectOption('outside')
  await shoot(page, 'clip')
  await apply(panel)
  project = await drawn(page)
  expect(project.features).toHaveLength(2)
  expect(profileOf(project, 0).closed).toBe(true)

  await selectFeatures(page, [first, second])
  panel = await openTool(page, 'Boundary and offset lines')
  await shoot(page, 'boundary')
  await apply(panel)
  project = await drawn(page)
  expect(project.features).toHaveLength(3)

  await selectFeatures(page, [second])
  panel = await openTool(page, 'Line texture')
  await expect(panel).toContainText(/\d+ lines, ready to be engraved/)
  await shoot(page, 'texture')
  await apply(panel)
  project = await drawn(page)
  expect(project.features.length).toBeGreaterThan(5)
  expect(project.featureDefinitions[project.features.at(-1)!.definitionId].operation).toBe('line')
})

test('freehand lines, measuring and aligning', async ({ app }) => {
  const { page } = app
  const panel = await openTool(page, 'Draw freehand')
  const box = (await page.getByTestId('drawing-surface').boundingBox())!
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(center.x + 80, center.y)
  await page.mouse.down()
  for (let i = 1; i <= 40; i += 1) {
    const angle = (i / 40) * Math.PI * 2
    await page.mouse.move(center.x + Math.cos(angle) * 80, center.y + Math.sin(angle) * 60)
  }
  await page.mouse.up()
  let project = await drawn(page)
  expect(project.features).toHaveLength(1)
  expect(profileOf(project, 0).closed).toBe(true)
  await shoot(page, 'freehand')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)

  await openTool(page, 'Find and measure shapes')
  await panel.getByRole('button', { name: 'Select 1', exact: true }).click()
  await expect(panel.getByTestId('shape-measures')).toContainText('Area')
  await shoot(page, 'measure')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()

  await openTool(page, 'Align to')
  const transform = async () => JSON.stringify((await getProject(page) as unknown as { features: unknown[] }).features[0])
  const before = await transform()
  await panel.getByRole('button', { name: 'Left edges', exact: true }).click()
  await expect.poll(transform).not.toBe(before)
  project = await drawn(page)
  expect(project.features).toHaveLength(1)
})

test('bent text can be retyped', async ({ app }) => {
  const { page } = app
  const ids = await page.evaluate(async () => {
    const { __pcTest: api } = window as unknown as {
      __pcTest: { startAddTextPlacement: (t: string) => Promise<void>; placePendingTextAt: (x: number, y: number) => Promise<string[]> }
    }
    await api.startAddTextPlacement('BEND')
    return api.placePendingTextAt(2, 2)
  })
  await selectFeatures(page, ids.slice(-1))
  const panel = await openTool(page, 'Distort')
  const corner = (await page.getByRole('button', { name: 'Corner 1', exact: true }).boundingBox())!
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await page.mouse.down()
  await page.mouse.move(corner.x - 30, corner.y - 30, { steps: 4 })
  await page.mouse.up()
  await shoot(page, 'bend-text')
  await apply(panel)
  await expect(panel).toHaveCount(0)
  const text = async () => {
    const project = await drawn(page)
    return project.featureDefinitions[project.features.at(-1)!.definitionId].text
  }
  expect((await text())?.reshape).toHaveLength(1)

  await page.evaluate(async (id) => {
    const { __pcImport } = window as unknown as {
      __pcImport: (path: string) => Promise<{ useTextEditRequestStore: { getState: () => { requestTextEdit: (id: string) => void } } }>
    }
    const { useTextEditRequestStore } = await __pcImport('/src/store/textEditRequestStore.ts')
    useTextEditRequestStore.getState().requestTextEdit(id)
  }, ids.at(-1)!)
  const dialog = page.locator('.dialog--text')
  await dialog.getByRole('textbox', { name: 'Text' }).fill('BENT AV')
  await dialog.getByLabel('Extra space (%)').fill('-20')
  await shoot(page, 'retype')
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
  expect(await text()).toMatchObject({ text: 'BENT AV', reshape: [expect.anything()] })
  await shoot(page, 'bent')
})
