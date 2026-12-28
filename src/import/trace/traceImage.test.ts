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
 * Picture tracing: known shapes come back with the right size, place, holes
 * and roles, in few enough nodes to edit.
 *
 * Run with: npx tsx src/import/trace/traceImage.test.ts
 */

import { flattenProfile } from '../../engine/toolpaths/geometry'
import { getProfileBounds, type SketchProfile } from '../../types/project'
import { suggestTrace, traceImage, tracedShapes, type TraceImage, type TracedOutline, type TraceSettings } from './traceImage'
import { assert, near, picture } from './traceFixtures'

function trace(image: TraceImage, patch: Partial<TraceSettings> = {}): TracedOutline[] {
  const result = traceImage(image, { ...suggestTrace(image), smoothing: 2, smallest: 0, width: image.cols, ...patch })
  assert(result.ok, `tracing failed: ${result.ok ? '' : result.reason}`)
  return result.outlines
}

function profileArea(profile: SketchProfile): number {
  const { points } = flattenProfile(profile)
  let sum = 0
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  })
  return Math.abs(sum / 2)
}

const inBox = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1

// ── A rectangle keeps its place, its size and four straight sides ───────
{
  const [outline, ...rest] = trace(picture(200, 100, inBox(20, 30, 150, 80)), { width: 400 })
  assert(rest.length === 0 && !outline.hole, 'one outer outline')
  const bounds = getProfileBounds(outline.profile)
  near(bounds.minX, 40, 1, 'left')
  near(bounds.minY, 60, 1, 'top, with Y down like the picture')
  near(bounds.maxX, 300, 1, 'right')
  near(bounds.maxY, 160, 1, 'bottom')
  assert(outline.profile.closed, 'closed')
  assert(outline.profile.segments.length === 4, `four sides, got ${outline.profile.segments.length}`)
  assert(outline.profile.segments.every((segment) => segment.type === 'line'), 'straight sides')
}

// ── A ring: smooth, accurate, few nodes, with its hole ──────────────────
for (const antialias of [true, false]) {
  const outlines = trace(picture(200, 200, (x, y) => {
    const r = Math.hypot(x - 100, y - 90)
    return r < 70 && r > 30
  }, antialias))
  assert(outlines.length === 2, `outer and hole, got ${outlines.length}`)
  assert(!outlines[0].hole && outlines[1].hole, 'the larger outline comes first and the smaller is the hole')
  for (const [i, radius] of [70, 30].entries()) {
    const { profile } = outlines[i]
    assert(profile.segments.length <= 12, `radius ${radius}: ${profile.segments.length} segments`)
    assert(profile.segments.every((segment) => segment.type === 'bezier'), `radius ${radius} is all curves`)
    for (const p of flattenProfile(profile).points) near(Math.hypot(p.x - 100, p.y - 90), radius, 1, `radius ${radius}`)
    near(profileArea(profile), Math.PI * radius * radius, Math.PI * radius * radius * 0.02, `area at ${radius}`)
  }
}

// ── Roles: carved areas are cut and their islands stay, or the reverse ──
{
  const outlines = trace(picture(90, 90, (x, y) => (
    (inBox(5, 5, 85, 85)(x, y) && !inBox(20, 20, 70, 70)(x, y)) || inBox(35, 35, 55, 55)(x, y)
  )))
  const roles = (use: 'carve' | 'cutout' | 'lines') => tracedShapes(outlines, use, 'logo', { x: 0, y: 0 }).map((shape) => shape.operation).join()
  assert(roles('carve') === 'subtract,add,subtract', `carve: ${roles('carve')}`)
  assert(roles('cutout') === 'add,subtract,add', `cut out: ${roles('cutout')}`)
  assert(roles('lines') === 'line,line,line', `lines: ${roles('lines')}`)
  const [moved] = tracedShapes(outlines, 'lines', 'logo', { x: 100, y: 50 })
  near(getProfileBounds(moved.profile).minX, 105, 0.6, 'moved right')
  near(getProfileBounds(moved.profile).minY, 55, 0.6, 'moved down')
  assert(moved.layerName === 'logo', 'the folder is named after the picture')
}

// ── Light artwork on a dark background, and on a transparent one ────────
{
  const box = inBox(20, 20, 60, 60)
  const light = picture(80, 80, (x, y) => !box(x, y))
  assert(suggestTrace(light).invert, 'a dark background inverts')
  near(trace(light)[0].area, 1600, 40, 'the light square is traced, not the background')

  const alpha = Float32Array.from({ length: 6400 }, (_, i) => (box((i % 80) + 0.5, Math.floor(i / 80) + 0.5) ? 1 : 0))
  const white: TraceImage = { width: 80, height: 80, cols: 80, rows: 80, gray: alpha, alpha }
  assert(suggestTrace(white).invert, 'white on transparent inverts')
  near(trace(white)[0].area, 1600, 40, 'white on transparent')
  const black: TraceImage = { ...white, gray: new Float32Array(6400) }
  assert(!suggestTrace(black).invert, 'black on transparent does not invert')
  near(trace(black)[0].area, 1600, 40, 'black on transparent')
}

// ── A low-contrast picture gets its own cutoff ──────────────────────────
{
  const image = picture(60, 60, inBox(15, 15, 45, 45))
  image.gray = image.gray.map((value) => 0.8 + value * 0.15)
  near(trace(image)[0].area, 900, 30, 'faint square')
}

// ── Marks touching the border close along it; specks are dropped ────────
{
  const image = picture(100, 100, (x, y) => inBox(0, 0, 40, 100)(x, y) || inBox(70, 70, 74, 74)(x, y))
  assert(trace(image).length === 2, 'the speck counts when nothing is too small')
  const outlines = trace(image, { smallest: 6 })
  assert(outlines.length === 1, 'the speck is left out')
  near(outlines[0].area, 4000, 80, 'the edge of the picture closes the shape')
}

// ── Diagonal neighbours: every boundary closes, whichever way they join ─
{
  const checks = picture(64, 64, (x, y) => (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0, false)
  for (const threshold of [0.4, 0.5, 0.6]) {
    const total = trace(checks, { threshold, invert: false, smoothing: 0 })
      .reduce((sum, { area, hole }) => sum + (hole ? -area : area), 0)
    near(total, 2048, 350, `half the board is marked at ${threshold}`)
  }
}

// ── Refusals ────────────────────────────────────────────────────────────
{
  const settings: TraceSettings = { threshold: 0.5, invert: false, smoothing: 0, smallest: 0, width: 10 }
  const reason = (image: TraceImage, patch: Partial<TraceSettings> = {}) => {
    const result = traceImage(image, { ...settings, ...patch })
    return result.ok ? 'ok' : result.reason
  }
  const blank = picture(20, 20, () => false)
  assert(reason(blank) === 'empty', 'a blank picture has no shapes')
  assert(reason(blank, { width: Number.NaN }) === 'invalid-size', 'no width')
  assert(reason(blank, { smallest: -1 }) === 'invalid-size', 'negative smallest size')
  const dots = picture(300, 300, (x, y) => x % 8 < 4 && y % 8 < 4)
  assert(reason(dots) === 'too-many', 'more shapes than a design has')
}

// ── A drop has one corner and still comes in whole ──────────────────────
{
  const drop = (x: number, y: number): boolean => Math.hypot(x - 50, y - 60) < 25
    || (y < 60 && y > 10 && Math.abs(x - 50) < ((y - 10) / 50) * 25 * 0.98)
  const result = traceImage(picture(100, 100, drop), { threshold: 0.5, invert: false, smoothing: 2, smallest: 0, width: 100 })
  assert(result.ok && result.outlines.length === 1, 'one shape')
  const { minY, maxY, minX, maxX } = getProfileBounds(result.outlines[0].profile)
  near(maxY - minY, 74, 4, 'as tall as drawn')
  near(maxX - minX, 50, 2, 'and as wide')
}

// ── Corners can be kept or rounded ──────────────────────────────────────
{
  const square = (x: number, y: number): boolean => Math.max(Math.abs(x - 50), Math.abs(y - 50)) < 30
  const segments = (corners?: number): number => {
    const result = traceImage(picture(100, 100, square), { threshold: 0.5, invert: false, smoothing: 2, corners, smallest: 0, width: 100 })
    assert(result.ok, 'traced')
    return result.outlines[0].profile.segments.length
  }
  assert(segments() === 4 && segments(10) === 4, `four sharp corners, got ${segments()}`)
  assert(segments(0) > 4, 'rounded ones')
}

console.log('traceImage tests passed')
