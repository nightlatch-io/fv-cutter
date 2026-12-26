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
 * Crop and contrast, applied before any kind of tracing.
 *
 * Run with: npx tsx src/import/trace/tracePicture.test.ts
 */

import { getProfileBounds } from '../../types/project'
import { cropPicture, raiseContrast, tracePicture, type PictureTraceSettings } from './tracePicture'
import { suggestTrace } from './traceImage'
import { assert, near, picture } from './traceFixtures'

const SETTINGS: PictureTraceSettings = {
  mode: 'shapes', threshold: 0.5, invert: false, smoothing: 2, smallest: 0, width: 100, contrast: 0, crop: null, colors: null, skipped: null,
}
const inBox = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1

// ── A crop is a picture of its own, at the finished width ───────────────
{
  const image = picture(200, 100, (x, y) => inBox(20, 20, 40, 40)(x, y) || inBox(120, 30, 160, 70)(x, y))
  const crop = { x: 0.5, y: 0, width: 0.5, height: 1 }
  const cropped = cropPicture(image, crop)
  assert(cropped.cols === 100 && cropped.rows === 100 && cropped.width === 100 && cropped.height === 100, 'half the picture')
  const result = tracePicture(image, { ...SETTINGS, width: 300, crop })
  assert(result.ok && result.outlines.length === 1, 'only the square inside the crop')
  const bounds = getProfileBounds(result.outlines[0].profile)
  near(bounds.minX, 60, 2, 'left')
  near(bounds.maxY, 210, 2, 'bottom')
  assert(cropPicture(image, null) === image, 'no crop is the picture itself')
  assert(cropPicture(image, { x: 0.999, y: 0.999, width: 0.0001, height: 0.0001 }).cols >= 2, 'never less than a picture')
}

// ── Contrast finds a faint line under a shadow; without it the shadow wins
{
  const image = picture(400, 300, () => false)
  const line = inBox(40, 148, 360, 152)
  image.gray = image.gray.map((_, i) => {
    const [x, y] = [i % 400, Math.floor(i / 400)]
    return (0.95 - 0.6 * (x / 400)) * (line(x, y) ? 0.75 : 1)
  })
  const bounds = (contrast: number) => {
    const { threshold } = suggestTrace(raiseContrast(image, contrast, false))
    const result = tracePicture(image, { ...SETTINGS, width: 400, contrast, threshold })
    assert(result.ok, 'traced')
    return getProfileBounds(result.outlines[0].profile)
  }
  assert(bounds(0).maxY - bounds(0).minY > 200, 'the shadow is traced without contrast')
  const lifted = bounds(10)
  near(lifted.minY, 148, 2, 'top of the line')
  near(lifted.maxY, 152, 2, 'bottom of the line')
  near(lifted.maxX - lifted.minX, 320, 12, 'the whole line')
  assert(raiseContrast(image, 0, false) === image, 'no contrast is the picture itself')
}

// ── Every kind of tracing goes through ──────────────────────────────────
{
  const image = picture(100, 100, inBox(20, 48, 80, 52))
  const lines = tracePicture(image, { ...SETTINGS, mode: 'centerlines' })
  assert(lines.ok && lines.outlines.length === 1 && !lines.outlines[0].profile.closed, 'single line')
  const colors = tracePicture({ ...image, rgb: Uint8Array.from({ length: 30000 }, (_, i) => image.gray[Math.floor(i / 3)] * 255) }, { ...SETTINGS, mode: 'colors' })
  assert(colors.ok && colors.palette?.length === 2, 'two colors')
}

console.log('tracePicture tests passed')
