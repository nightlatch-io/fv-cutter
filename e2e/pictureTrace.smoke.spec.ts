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

import { test, expect } from './fixtures'
import { getProject } from './helpers'
import { openImportDialog } from './importGeometry.helpers'
import { pngFile } from '../src/test/pngFixtures'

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
