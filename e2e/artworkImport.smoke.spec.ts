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

/** PDF and EPS artwork through the real import dialog. */

import { test, expect } from './fixtures'
import { getProject } from './helpers'
import { openImportDialog } from './importGeometry.helpers'
import { epsFile, layeredPdf, lockedPdf, picturePdf } from '../src/test/artworkFixtures'

function folders(project: Record<string, unknown>): string[] {
  return (project.featureFolders as Array<{ name: string }>).map((folder) => folder.name)
}

test('a PDF brings in its layers, with the hidden one left out', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'logo.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await layeredPdf()) })
  await expect(dialog.locator('[data-testid="import-artwork-size"]')).toContainText('2.7')
  const layers = dialog.locator('.import-dialog__layer-row')
  await expect(layers).toHaveCount(3)
  await expect(layers.filter({ hasText: 'Notes' }).locator('input')).not.toBeChecked()
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()
  const project = await getProject(app.page)
  expect(project.features).toHaveLength(3)
  expect(folders(project).sort()).toEqual(['Cut', 'Engrave'])
})

test('another page can be chosen, with letters as outlines', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'logo.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await layeredPdf()) })
  const page = dialog.locator('[data-testid="import-artwork-page"]')
  await page.fill('2')
  await expect(page).toBeEnabled()
  await expect(page).toHaveValue('2')
  await expect(dialog.locator('.import-dialog__layer-row')).toHaveCount(0)
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()
  expect((await getProject(app.page)).features).toHaveLength(3)
})

test('a locked PDF is refused in words', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer: Buffer.from(lockedPdf()) })
  await expect(dialog.locator('.cam-field-message')).toContainText('password')
})

test('an EPS is imported at its real size', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  const buffer = Buffer.from(epsFile('100 100 72 36 rectfill 172 136 20 0 360 arc stroke'))
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'sign.eps', mimeType: 'application/postscript', buffer })
  await expect(dialog.locator('[data-testid="import-artwork-size"]')).toContainText('2 × 1')
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()
  const project = await getProject(app.page)
  expect(project.features).toHaveLength(2)
  expect(folders(project)).toEqual(['sign'])
})

test('pictures in a PDF are traced in place, or one by one with their own settings', async ({ app }) => {
  const dialog = await openImportDialog(app.page)
  const file = { name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await picturePdf()) }
  await dialog.locator('input[type="file"]').setInputFiles(file)
  // A page with nothing but pictures starts with tracing on.
  await expect(dialog.locator('[data-testid="import-artwork-trace-pictures"]')).toBeChecked()
  await dialog.locator('.dialog-footer .btn-primary').click()
  await expect(dialog).not.toBeVisible()
  const traced = (await getProject(app.page)).features
  expect(traced).toHaveLength(3)

  const again = await openImportDialog(app.page)
  await again.locator('input[type="file"]').setInputFiles(file)
  await again.locator('[data-testid="import-artwork-picture-3"]').click()
  await expect(again.locator('[data-testid="import-picture-use"]')).toHaveValue('trace')
  await again.locator('.dialog-footer .btn-primary').click()
  await expect(again).not.toBeVisible()
  expect((await getProject(app.page)).features).toHaveLength(4)
})
