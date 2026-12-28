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

// Outside the page or the mask is left out; a mask cuts what crosses it, the edge of the page does not.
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
  assert.equal(getProfileBounds(r.paths[1].profile).maxX, 20)
  assert.equal(getProfileBounds(r.paths[0].profile).maxX, 110)
  assert.deepEqual(r.finish(1, 1).notes, [])
}

/** A circle of four curves. */
function circle(x: number, y: number, r: number): SketchProfile[] {
  const k = r * 0.5523
  const outline = new OutlineBuilder()
  outline.moveTo({ x: x + r, y })
  outline.curveTo({ x: x + r, y: y + k }, { x: x + k, y: y + r }, { x, y: y + r })
  outline.curveTo({ x: x - k, y: y + r }, { x: x - r, y: y + k }, { x: x - r, y })
  outline.curveTo({ x: x - r, y: y - k }, { x: x - k, y: y - r }, { x, y: y - r })
  outline.curveTo({ x: x + k, y: y - r }, { x: x + r, y: y - k }, { x: x + r, y })
  outline.close()
  return outline.subpaths
}
const kinds = (profile: SketchProfile): string => profile.segments.map(({ type }) => type[0]).sort().join('')

// Cutting keeps curves: a square inside a round mask, a ring cut in half, a line that crosses.
{
  const r = new ArtworkRecorder(100, 50)
  const round = narrowClip(r.pageClip(), circle(50, 25, 20))
  r.paint('path', box(50, 0, 50, 50), FILL, round, null)
  assert.equal(kinds(r.paths[0].profile), 'bbl', 'two quarter curves and the side of the square')
  const { minX, maxX, minY, maxY } = getProfileBounds(r.paths[0].profile)
  assert.deepEqual([minX, maxX, minY, maxY].map((n) => Math.round(n * 100) / 100), [50, 70, 5, 45])
  // The edge of the same shape, drawn after its area, adds nothing.
  r.paint('path', box(50, 0, 50, 50), STROKE, round, null)
  assert.equal(r.paths.length, 1)
  // Untouched by the mask: exactly as drawn.
  r.paint('path', circle(50, 25, 5), FILL, round, null)
  assert.deepEqual(r.paths[1].profile.segments.length, 4)

  const half = narrowClip(r.pageClip(), box(0, 0, 50, 50))
  r.paint('path', [...circle(50, 25, 15), ...circle(50, 25, 10)], { ...FILL, evenOdd: true }, half, 'ring')
  assert.deepEqual(r.paths.slice(2).map((p) => kinds(p.profile)), ['bbbbll'], 'one half ring')

  r.paint('path', open([0, 25], [100, 25]), STROKE, round, 'line')
  const line = r.paths[3].profile
  assert.deepEqual([line.closed, line.segments.length], [false, 1])
  assert.deepEqual([getProfileBounds(line).minX, getProfileBounds(line).maxX].map(Math.round), [30, 70])
  // A closed line keeps the part inside as one open line, wherever it started.
  r.paint('path', circle(70, 25, 5), STROKE, round, 'round line')
  assert.equal(r.paths.length, 5)
  assert.equal(r.paths[4].profile.closed, false)
}

// A mask inside a mask leaves open what both do.
{
  const r = new ArtworkRecorder(100, 50)
  const both = narrowClip(narrowClip(r.pageClip(), circle(40, 25, 20)), circle(60, 25, 20))
  r.paint('path', box(0, 0, 100, 50), FILL, both, null)
  const b = getProfileBounds(r.paths[0].profile)
  assert.deepEqual([Math.round(b.minX), Math.round(b.maxX)], [40, 60])
}

// Pictures sent in strips become one; dots do not count.
{
  const r = new ArtworkRecorder(100, 50)
  const strip = (y: number, height: number): void => r.picture({
    width: 40, height, rgba: new Uint8ClampedArray(40 * height * 4).fill(y), matrix: { a: 40, b: 0, c: 0, d: height, e: 10, f: y },
    clip: r.pageClip(), layer: null,
  })
  strip(5, 10)
  strip(15, 10)
  strip(25, 4)
  strip(40, 2)
  const { pictures } = r.finish(1, 1)
  assert.equal(pictures.length, 1)
  assert.deepEqual([pictures[0].height, pictures[0].matrix.d, pictures[0].rgba.length], [24, 24, 40 * 24 * 4])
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
