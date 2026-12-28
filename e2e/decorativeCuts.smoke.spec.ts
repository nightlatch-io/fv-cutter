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

/** A framed plaque with a moulding, a prism, a texture and engraving, made from the Add menu and checked in the simulation. */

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

function plaqueProject(): Project {
  const base = newProject('Plaque', 'mm')
  const tool = (id: string, name: string, patch: Partial<Tool>): Tool => ({ ...defaultTool('mm', 1), id, name, maxCutDepth: 0, ...patch })
  let project: Project = {
    ...base,
    stock: { ...base.stock, profile: rectProfile(0, 0, 260, 180), thickness: THICKNESS },
    origin: { ...base.origin, x: 0, y: 180, z: THICKNESS },
    tools: [
      tool('mill', '6 mm end mill', { type: 'flat_endmill', diameter: 6, defaultStepdown: 3, defaultStepover: 0.4 }),
      tool('ball', '6 mm ball nose', { type: 'ball_endmill', diameter: 6, defaultStepover: 0.1 }),
      tool('vbit', '90° V-bit', { type: 'v_bit', diameter: 30, vBitAngle: 90 }),
    ],
  }
  const line = (points: Point[]): SketchProfile => ({ start: points[0], segments: points.slice(1).map((to) => ({ type: 'line', to })), closed: false })
  project = withLine(project, 'Rail', rectProfile(35, 35, 150, 110))
  project = withLine(project, 'Section', line([{ x: 215, y: 60 }, { x: 218, y: 60 }, ...Array.from({ length: 13 }, (_, index) => {
    const angle = (index * Math.PI) / 24
    return { x: 218 + 14 * Math.sin(angle), y: 69 - 7 * Math.cos(angle) }
  }), { x: 238, y: 69 }]))
  project = withLine(project, 'Bar', polygonProfile([{ x: 50, y: 50 }, { x: 74, y: 50 }, { x: 74, y: 106 }, { x: 110, y: 106 }, { x: 110, y: 130 }, { x: 50, y: 130 }]))
  project = withLine(project, 'Field', rectProfile(120, 45, 55, 50))
  return withLine(project, 'Label', rectProfile(122, 108, 50, 26))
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

test('the decorative cuts are added from the menu and cut material', async ({ app, ui }) => {
  test.setTimeout(120_000)
  const { page } = app
  if (shots) page.setDefaultTimeout(8000)
  await seedProject(page, JSON.stringify(plaqueProject()))

  await add(page, ui, ['Rail', 'Section'], 'Moulding')
  await expect.poll(async () => (await project(page)).operations.map(({ pass }) => pass)).toEqual(['rough', 'finish'])
  await ui.cam.operationGroup(page, 'Strategy').click()
  await page.locator('.properties-check').filter({ hasText: 'Keep outside corners sharp' }).click()
  await expect.poll(async () => (await project(page)).operations.map(({ moulding }) => moulding?.sharpCorners)).toEqual([true, true])
  await shoot(page, '1-moulding-settings')

  await add(page, ui, ['Bar'], 'Prism')
  await page.getByRole('button', { name: 'Set depth for a full ridge' }).click()
  // The widest spot is the elbow of the L: a circle of radius 24 * sqrt(2) / (1 + sqrt(2)) fits there.
  await expect.poll(async () => (await project(page)).operations[2]?.carveDepth).toBeCloseTo(14.06, 1)
  await shoot(page, '2-prism-settings')

  await add(page, ui, ['Field'], 'Texture')
  await field(page, 'Longest groove').fill('18')
  await field(page, 'Longest groove').press('Enter')
  await expect.poll(async () => (await project(page)).operations[3]?.texture?.length).toBe(18)
  await shoot(page, '3-texture-settings')

  // With nothing selected a texture covers the board.
  await add(page, ui, [], 'Texture')
  await expect.poll(async () => (await project(page)).operations[4]?.target).toEqual({ source: 'stock' })
  await page.keyboard.press('Control+z')
  await expect(ui.operations.rows(page)).toHaveCount(4)

  await add(page, ui, ['Label'], 'Quick engrave')
  await expect(ui.operations.rows(page)).toHaveCount(5)
  await shoot(page, '4-engrave-settings')

  await ui.viewMenu.tabSimulation(page).click()
  await ui.simSetup.modeVisible(page).click()
  const viewport = ui.simSetup.viewport(page)
  await expect.poll(async () => Number(await viewport.getAttribute('data-simulation-removed-cells')), { timeout: 90_000 }).toBeGreaterThan(0)
  await expect(ui.generation.gearStatus(page)).toHaveAttribute('aria-label', /up to date/, { timeout: 60_000 })
  if (shots) {
    await ui.simSetup.detail(page).fill('1480')
    await page.waitForTimeout(4000)
    await shoot(page, '5-simulation')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(`${shots}/plaque.camj`, JSON.stringify(await project(page)))
  }
})
