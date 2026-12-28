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

/**
 * Picture tracing settings that follow from one another in the import dialog.
 *
 * Run with: npx tsx src/components/project/pictureTraceForm.test.ts
 */

import type { HeightImage } from '../../import/heightImage/heightImage'
import { assert, near, picture } from '../../import/trace/traceFixtures'
import { getStockBounds, newProject } from '../../types/project'
import {
  changeColorCount,
  joinColor,
  changeContrast,
  changeCrop,
  changeTraceMode,
  defaultPictureTraceForm,
  parsePictureTraceForm,
  pictureTraceOffset,
  toggleColor,
} from './pictureTraceForm'

const { stock } = newProject('trace', 'mm')
const bounds = getStockBounds(stock)
const image: HeightImage = { ...picture(400, 200, (x, y) => x > 40 && x < 100 && y > 40 && y < 160), bitDepth: 8, colored: false }
const form = defaultPictureTraceForm(image, stock, 'mm')

// ── Cropping ────────────────────────────────────────────────────────────
{
  const half = changeCrop(image, form, { x: 0, y: 0, width: 0.5, height: 1 }, stock, 'mm')
  const width = Number(half.width)
  near(width, 0.9 * Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY), 0.1, 'the square that is left fits the stock')
  const offset = pictureTraceOffset(image, parsePictureTraceForm(half), stock)
  near(offset.x + width / 2, (bounds.minX + bounds.maxX) / 2, 0.1, 'centred across')
  near(offset.y + width / 2, (bounds.minY + bounds.maxY) / 2, 0.1, 'centred along')
  const again = changeCrop(image, half, { x: 0.5, y: 0.5, width: 0.5, height: 0.5 }, stock, 'mm')
  assert(JSON.stringify(again.crop) === JSON.stringify({ x: 0.25, y: 0.5, width: 0.25, height: 0.5 }), 'a crop inside a crop')
  const whole = changeCrop(image, again, null, stock, 'mm')
  assert(whole.crop === null && whole.width === form.width, 'the whole picture again')
}

// ── Contrast moves the cutoff to where the picture now divides ──────────
{
  const faint = { ...image, gray: image.gray.map((value) => 0.5 + value * 0.2) }
  const start = defaultPictureTraceForm(faint, stock, 'mm')
  const raised = changeContrast(faint, start, 10)
  assert(raised.contrast === 10 && raised.threshold < start.threshold, `cutoff ${start.threshold} to ${raised.threshold}`)
  assert(changeContrast(faint, raised, 0).threshold === start.threshold, 'and back')
}

// ── Colors ──────────────────────────────────────────────────────────────
{
  const palette = [
    { color: '#ffffff', share: 0.8, background: true },
    { color: '#ff0000', share: 0.2, background: false },
  ]
  const red = toggleColor(form, palette, '#ff0000')
  assert(red.skipped?.join() === '#ffffff,#ff0000', 'the background stays out when another color is taken out')
  assert(toggleColor(red, palette, '#ffffff').skipped?.join() === '#ff0000', 'a color taken back in')
  assert(changeColorCount(red, 5).skipped === null && changeColorCount(red, 5).colors === 5, 'other colors start afresh')
  assert(changeCrop(image, red, { x: 0, y: 0, width: 0.5, height: 1 }, stock, 'mm').skipped === null, 'so do those of a crop')
}

// ── Strokes start with the paper's shade taken out, solid shapes do not ─
{
  const lines = changeTraceMode(image, form, 'centerlines')
  assert(parsePictureTraceForm(lines).mode === 'centerlines' && lines.contrast === 5, 'strokes start with contrast')
  assert(lines.threshold === changeContrast(image, form, 5).threshold, 'and the cutoff that goes with it')
  const shapes = changeTraceMode(image, lines, 'shapes')
  assert(shapes.contrast === 0 && shapes.threshold === form.threshold, 'shapes start without')
  assert(changeTraceMode(image, lines, 'colors').contrast === 5, 'colors have no contrast to change')
}

// ── Joining colors ──────────────────────────────────────────────────────
{
  const one = joinColor(form, '#111111', '#222222')
  assert(one.joined['#111111'] === '#222222', 'joined')
  const chain = joinColor(one, '#222222', '#333333')
  assert(chain.joined['#111111'] === '#333333' && chain.joined['#222222'] === '#333333', 'what had joined it moves along')
  assert(Object.keys(joinColor(chain, '#111111', null).joined).join() === '#222222', 'on its own again')
  assert(Object.keys(changeColorCount(chain, 3).joined).length === 0, 'other colors start afresh')
}

console.log('pictureTraceForm.test.ts: all tests passed')
