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


/** Run with: npx tsx src/import/artwork/pagePictures.test.ts */

import assert from 'node:assert/strict'
import { getProfileBounds } from '../../types/project'
import { ArtworkRecorder, OutlineBuilder, narrowClip, type ArtworkClip, type ArtworkPicture } from './artwork'
import { pictureWidth, placeOnPage, tracePagePicture } from './pagePictures'
import { heightImageFromPixels } from '../heightImage/heightImage'
import { tracePicture } from '../trace/tracePicture'

/** White, 60 by 40 pixels, with a black square of 20 whose top left corner is at 10,5. */
function pixels(): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(60 * 40 * 4).fill(255)
  for (let y = 5; y < 25; y += 1) for (let x = 10; x < 30; x += 1) rgba.fill(0, (y * 60 + x) * 4, (y * 60 + x) * 4 + 3)
  return rgba
}
const page = new ArtworkRecorder(200, 200).pageClip()
const picture = (matrix: ArtworkPicture['matrix'], clip: ArtworkClip = page): ArtworkPicture => ({ width: 60, height: 40, rgba: pixels(), matrix, clip, layer: null })
const bounds = (shape: { profile: Parameters<typeof getProfileBounds>[0] }): number[] => {
  const b = getProfileBounds(shape.profile)
  return [b.minX, b.minY, b.maxX, b.maxY].map((n) => Math.round(n * 72))
}
const options = { name: 'logo', units: 'inch', use: 'carve' } as const

// At its size and place on the page, then turned a quarter.
const upright = tracePagePicture(picture({ a: 120, b: 0, c: 0, d: 80, e: 20, f: 30 }), options)
assert.deepEqual(upright.map((shape) => [shape.name, shape.operation, bounds(shape)]), [['logo', 'subtract', [40, 40, 80, 80]]])
const turned = tracePagePicture(picture({ a: 0, b: 120, c: -80, d: 0, e: 100, f: 0 }), options)
assert.deepEqual(turned.map(bounds), [[50, 20, 90, 60]])

// The mask of the picture cuts what was traced in it.
const corner = new OutlineBuilder()
corner.rect({ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 200 }, { x: 0, y: 200 })
const masked = tracePagePicture(picture({ a: 120, b: 0, c: 0, d: 80, e: 20, f: 30 }, narrowClip(page, corner.subpaths)), options)
assert.deepEqual(masked.map(bounds), [[40, 40, 60, 80]])

// Set by hand: half the picture at twice its size, growing from the corner of the picture.
{
  const source = picture({ a: 120, b: 0, c: 0, d: 80, e: 20, f: 30 })
  const image = heightImageFromPixels(source)
  assert.equal(pictureWidth(source, 'inch') * 72, 120)
  const settings = {
    mode: 'shapes', threshold: 0.5, invert: false, contrast: 0, colors: null, skipped: null, smoothing: 0, smallest: 0,
    crop: { x: 0, y: 0, width: 0.5, height: 1 }, width: 120 / 72,
  } as const
  const traced = tracePicture(image, settings)
  assert.ok(traced.ok)
  assert.deepEqual(placeOnPage(traced.outlines, source, image, settings, 'inch').map(bounds), [[60, 50, 140, 130]])
}

// Nothing in it, nothing to import.
assert.deepEqual(tracePagePicture({ ...picture({ a: 60, b: 0, c: 0, d: 40, e: 0, f: 0 }), rgba: new Uint8ClampedArray(60 * 40 * 4).fill(255) }, options), [])

console.log('pagePictures tests passed')
