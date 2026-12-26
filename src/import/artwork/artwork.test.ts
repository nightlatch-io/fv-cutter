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
 * What the PDF and EPS readers hand to the import: which painted paths are
 * worth importing, and the shapes they become.
 * Run with: npx tsx src/import/artwork/artwork.test.ts
 */

import assert from 'node:assert/strict'
import { getProfileBounds, type SketchProfile } from '../../types/project'
import { ArtworkRecorder, OutlineBuilder, artworkShapes, narrowClip, type ArtworkPaint } from './artwork'

const FILL: ArtworkPaint = { fill: true, white: false, stroke: false }
const WHITE: ArtworkPaint = { fill: true, white: true, stroke: false }
const STROKE: ArtworkPaint = { fill: false, white: false, stroke: true }

function box(x: number, y: number, w: number, h: number): SketchProfile[] {
  const outline = new OutlineBuilder()
  outline.rect({ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h })
  return outline.subpaths
}

function open(...points: [number, number][]): SketchProfile[] {
  const outline = new OutlineBuilder()
  points.forEach(([x, y], i) => (i === 0 ? outline.moveTo({ x, y }) : outline.lineTo({ x, y })))
  return outline.subpaths
}

// The white paper goes, a white shape on it stays.
{
  const r = new ArtworkRecorder(100, 50)
  r.paint('path', box(0, 0, 100, 50), WHITE, r.pageClip(), null)
  r.paint('path', box(10, 10, 20, 20), WHITE, r.pageClip(), null)
  assert.equal(r.finish(1, 1).paths.length, 1)
}

// Filled and then stroked is one outline; the same on another layer is another.
{
  const r = new ArtworkRecorder(100, 50)
  r.paint('path', box(10, 10, 20, 20), FILL, r.pageClip(), 'A')
  r.paint('path', box(10, 10, 20, 20), STROKE, r.pageClip(), 'A')
  r.paint('path', box(10, 10, 20, 20), STROKE, r.pageClip(), 'B')
  const art = r.finish(1, 1, new Set(['B']))
  assert.deepEqual(art.paths.map((p) => [p.layer, p.hasFill, p.hasStroke]), [['A', true, true], ['B', false, true]])
  assert.deepEqual(art.layers, [{ name: 'A', visible: true }, { name: 'B', visible: false }])
}

// A filled path closes by itself, a stroked one only when it ends where it began.
{
  const r = new ArtworkRecorder(100, 50)
  r.paint('path', open([10, 10], [30, 10], [30, 30]), FILL, r.pageClip(), null)
  r.paint('path', open([40, 10], [60, 10], [60, 30]), STROKE, r.pageClip(), null)
  r.paint('path', open([70, 10], [90, 10], [90, 30], [70, 10]), STROKE, r.pageClip(), null)
  r.paint('path', open([5, 5], [6, 5]), FILL, r.pageClip(), null)
  assert.deepEqual(r.finish(1, 1).paths.map((p) => p.profile.closed), [true, false, true])
}

// Outside the page or the mask is left out; cut by a mask is imported whole and said.
{
  const r = new ArtworkRecorder(100, 50)
  r.paint('path', box(200, 10, 20, 20), FILL, r.pageClip(), null)
  assert.equal(r.paths.length, 0)
  r.paint('path', box(90, 10, 20, 20), FILL, r.pageClip(), null)
  assert.deepEqual(r.finish(1, 1).notes, [])
  const clip = narrowClip(r.pageClip(), box(0, 0, 20, 20))
  r.paint('path', box(30, 0, 5, 5), FILL, clip, null)
  assert.equal(r.paths.length, 1)
  r.paint('path', box(10, 0, 30, 5), FILL, clip, null)
  assert.equal(getProfileBounds(r.paths[1].profile).maxX, 40)
  assert.deepEqual(r.finish(1, 1).notes, ['masks'])
}

// Color poured through a mask gives the mask's shape.
{
  const r = new ArtworkRecorder(100, 50)
  const clip = narrowClip(r.pageClip(), open([10, 10], [40, 10], [25, 40]))
  r.paint('path', box(0, 0, 100, 50), FILL, clip, null)
  const { paths, notes } = r.finish(1, 1)
  assert.equal(paths.length, 1)
  assert.equal(paths[0].profile.segments.length, 3)
  assert.deepEqual(notes, [])
}

// Real size in the project's units, layers chosen by name.
{
  const r = new ArtworkRecorder(144, 72)
  r.paint('path', box(0, 0, 72, 36), FILL, r.pageClip(), 'Cut')
  r.paint('text', box(72, 0, 36, 36), FILL, r.pageClip(), 'Text')
  r.paint('path', box(100, 40, 5, 5), FILL, r.pageClip(), null)
  const art = r.finish(1, 1)
  const inch = artworkShapes(art, { name: 'logo', sourceType: 'pdf', units: 'inch', layers: null })
  assert.deepEqual(inch.map((s) => s.layerName), ['Cut', 'Text', 'logo'])
  assert.equal(getProfileBounds(inch[0].profile).maxX, 1)
  const mm = artworkShapes(art, { name: 'logo', sourceType: 'pdf', units: 'mm', layers: new Set(['Cut']) })
  assert.equal(mm.length, 2)
  assert.ok(Math.abs(getProfileBounds(mm[0].profile).maxX - 25.4) < 1e-9)
}

console.log('artwork tests passed')
