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

/** A sign with an inlay, a chamfered border and flutes, made from the Add menu and checked in the simulation. */

import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import type * as selectors from './selectors'
import { getProject, seedProject, selectFeatures } from './helpers'
import { defaultTool, newProject, polygonProfile, rectProfile, type Point, type Project, type SketchProfile, type Tool } from '../src/types/project'

const shots = process.env.FV_SHOTS
const THICKNESS = 18

async function shoot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}

/** Adds a line feature with its own definition. */
function withLine(project: Project, id: string, profile: SketchProfile): Project {
  return {
    ...project,
    featureDefinitions: {
      ...project.featureDefinitions,
      [`def-${id}`]: { id: `def-${id}`, kind: 'polygon', profile, dimensions: [], text: null, stl: null, operation: 'line' },
    },
    features: [...project.features, {
      id, name: id, definitionId: `def-${id}`, transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, constraints: [],
      z_top: THICKNESS, z_bottom: 0, authoringFace: 'top', folderId: null, visible: true, locked: false,
    }],
    featureTree: [...project.featureTree, { type: 'feature', featureId: id }],
  }
}

function star(cx: number, cy: number): Point[] {
  return Array.from({ length: 10 }, (_, index) => {
    const radius = index % 2 === 0 ? 30 : 12
    const angle = (index * Math.PI) / 5 - Math.PI / 2
    return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }
  })
}

function signProject(): Project {
  const base = newProject('Sign', 'mm')
  const tool = (id: string, name: string, patch: Partial<Tool>): Tool => ({ ...defaultTool('mm', 1), id, name, maxCutDepth: 0, ...patch })
  let project: Project = {
    ...base,
    stock: { ...base.stock, profile: rectProfile(0, 0, 320, 150), thickness: THICKNESS },
    origin: { ...base.origin, x: 0, y: 150, z: THICKNESS },
    tools: [
      tool('mill', '3 mm end mill', { type: 'flat_endmill', diameter: 3 }),
      tool('vbit', '60° V-bit', { type: 'v_bit', diameter: 20, vBitAngle: 60 }),
      tool('ball', '6 mm ball nose', { type: 'ball_endmill', diameter: 6 }),
    ],
  }
  project = withLine(project, 'Star', polygonProfile(star(110, 50)))
  project = withLine(project, 'Border', rectProfile(6, 6, 208, 138))
  for (let index = 0; index < 4; index += 1) {
    const y = 104 + index * 10
    project = withLine(project, `Flute ${index + 1}`, { start: { x: 25, y }, segments: [{ type: 'line', to: { x: 195, y } }], closed: false })
  }
  return project
}

const project = async (page: Page) => (await getProject(page)) as unknown as Project

async function add(page: Page, ui: typeof selectors, features: string[], label: string) {
  await selectFeatures(page, features)
  await ui.operations.headerAddButton(page).click()
  await ui.operations.addMenu(page).locator('.cam-operation-item')
    .filter({ has: page.getByRole('button', { name: label, exact: true }) })
    .getByRole('button', { name: 'Add', exact: true }).click()
}

const field = (page: Page, label: string) => page.locator('.properties-field').filter({ hasText: label }).locator('input').first()

test('an inlay, a chamfer and flutes are added from the menu and cut material', async ({ app, ui }) => {
  test.setTimeout(120_000)
  const { page } = app
  await seedProject(page, JSON.stringify(signProject()))

  await add(page, ui, ['Star'], 'V-carve inlay')
  await expect.poll(async () => (await project(page)).operations.length).toBe(4)
  expect((await project(page)).features.map(({ name }) => name)).toContain('Star plug')
  await field(page, 'Pocket depth').fill('6')
  await field(page, 'Pocket depth').press('Enter')
  await expect.poll(async () => (await project(page)).operations.map(({ inlay }) => inlay?.pocketDepth)).toEqual([6, 6, 6, 6])
  await shoot(page, '1-inlay-settings')

  await add(page, ui, ['Border'], 'Chamfer')
  await expect(field(page, 'Chamfer width')).toHaveValue(/^3/)
  await add(page, ui, ['Flute 1', 'Flute 2', 'Flute 3', 'Flute 4'], 'Fluting')
  await expect(ui.operations.rows(page)).toHaveCount(6)
  await field(page, 'Carve depth').fill('2.5')
  await field(page, 'Carve depth').press('Enter')
  await shoot(page, '2-fluting-settings')

  await ui.viewMenu.tabSimulation(page).click()
  await ui.simSetup.modeVisible(page).click()
  const viewport = ui.simSetup.viewport(page)
  await expect.poll(async () => Number(await viewport.getAttribute('data-simulation-removed-cells')), { timeout: 90_000 }).toBeGreaterThan(0)
  await expect(ui.generation.gearStatus(page)).toHaveAttribute('aria-label', /up to date/, { timeout: 60_000 })
  await shoot(page, '3-simulation')
  if (shots) {
    await ui.simSetup.detail(page).fill('1480')
    await page.waitForTimeout(4000)
    await shoot(page, '4-simulation-fine')
    const box = (await viewport.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -500)
    await page.waitForTimeout(1500)
    await shoot(page, '5-simulation-close')
  }
  if (shots) {
    const { writeFileSync } = await import('node:fs')
    writeFileSync(`${shots}/sign-with-inlay.camj`, JSON.stringify(await project(page)))
  }
})
