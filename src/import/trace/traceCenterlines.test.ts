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
 * Single-line tracing: a drawn stroke comes back as one line down its middle.
 *
 * Run with: npx tsx src/import/trace/traceCenterlines.test.ts
 */

import { flattenProfile } from '../../engine/toolpaths/geometry'
import type { Point, SketchProfile } from '../../types/project'
import { traceCenterlines, type CenterlineSettings } from './traceCenterlines'
import { suggestCutoff } from './tracePicture'
import type { TraceImage } from './traceImage'
import { assert, near, picture } from './traceFixtures'

const SETTINGS: CenterlineSettings = { threshold: 0.5, invert: false, smoothing: 2, smallest: 0, width: 200 }

function strokes(image: TraceImage, patch: Partial<CenterlineSettings> = {}): SketchProfile[] {
  const result = traceCenterlines(image, { ...SETTINGS, width: image.cols, ...patch })
  assert(result.ok, `tracing failed: ${result.ok ? '' : result.reason}`)
  return result.outlines.map(({ profile }) => profile)
}

const segmentDistance = (p: Point, a: Point, b: Point): number => {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t)
}
/** Dark within `half` of any of these polylines. */
const pen = (half: number, ...lines: Point[][]) => (x: number, y: number) =>
  lines.some((line) => line.slice(1).some((b, i) => segmentDistance({ x, y }, line[i], b) <= half))
const at = (x: number, y: number): Point => ({ x, y })
const last = (profile: SketchProfile): Point => profile.segments[profile.segments.length - 1].to
const ends = (profile: SketchProfile): Point[] => [profile.start, last(profile)].sort((a, b) => a.x - b.x || a.y - b.y)

// ── A straight pen stroke is one straight open line down its middle ─────
for (const half of [1, 2.5, 6]) {
  const [line, ...rest] = strokes(picture(200, 100, pen(half, [at(30, 40), at(160, 70)])))
  assert(rest.length === 0, `half ${half}: one stroke, got ${rest.length + 1}`)
  assert(!line.closed, 'open')
  assert(line.segments.length <= 2, `half ${half}: few segments, got ${line.segments.length}`)
  for (const p of flattenProfile(line).points) assert(segmentDistance(p, at(30, 40), at(160, 70)) < 0.8, `half ${half}: on the middle`)
  const [a, b] = ends(line)
  near(a.x, 30, half + 1, `half ${half}: start`)
  near(b.x, 160, half + 1, `half ${half}: end`)
}

// ── A stroke that fades below the cutoff for a while stays one line ─────
{
  const drawn = picture(200, 60, pen(2.5, [at(20, 30), at(180, 30)]))
  const faded = (level: number): TraceImage => ({
    ...drawn,
    gray: drawn.gray.map((value, i) => {
      const x = i % 200
      const strength = Math.min(1, Math.max(level, Math.abs(x - 100) / 10 - 1))
      return 1 - (1 - value) * strength
    }),
  })
  assert(strokes(faded(0.42)).length === 1, 'a lighter stretch does not break the stroke')
  assert(strokes(faded(0.1)).length === 2, 'a real gap stays a gap')
  const apart = picture(200, 60, pen(2.5, [at(20, 15), at(180, 15)]))
  const pale = picture(200, 60, pen(2.5, [at(20, 45), at(180, 45)]))
  const both = { ...apart, gray: apart.gray.map((value, i) => value - (1 - pale.gray[i]) * 0.42) }
  assert(strokes(both).length === 1, 'a pale line on its own is still left out')
}

// ── A square-ended bar keeps a straight end, without hooks to its corners
{
  const [line, ...rest] = strokes(picture(120, 60, (x, y) => x > 20 && x < 100 && y > 22 && y < 38))
  assert(rest.length === 0, 'no forks at the ends')
  for (const p of flattenProfile(line).points) near(p.y, 30, 0.8, 'straight to its end')
}

// ── A drawn circle is one closed line ───────────────────────────────────
{
  const [ring, ...rest] = strokes(picture(120, 120, (x, y) => Math.abs(Math.hypot(x - 60, y - 60) - 40) < 3))
  assert(rest.length === 0 && ring.closed, 'one closed line')
  for (const p of flattenProfile(ring).points) near(Math.hypot(p.x - 60, p.y - 60), 40, 0.8, 'on the circle')
}

// ── A sharp corner stays one line with a sharp corner ───────────────────
{
  const [corner, ...rest] = strokes(picture(120, 120, pen(2.5, [at(20, 20), at(20, 100), at(100, 100)])))
  assert(rest.length === 0, 'one line round the corner')
  const nearest = Math.min(...[corner.start, ...corner.segments.map(({ to }) => to)].map((p) => Math.hypot(p.x - 20, p.y - 100)))
  assert(nearest < 1.6, `a node at the corner, ${nearest} away`)
}

// ── Crossing strokes stay two through lines; a T keeps its bar whole ────
{
  const cross = strokes(picture(140, 140, pen(3, [at(20, 30), at(120, 110)], [at(25, 115), at(115, 25)])))
  assert(cross.length === 2, `two strokes, got ${cross.length}`)
  assert(cross.every((line) => Math.hypot(last(line).x - line.start.x, last(line).y - line.start.y) > 115), 'each runs right through')

  const tee = strokes(picture(140, 140, pen(3, [at(20, 30), at(120, 30)], [at(70, 30), at(70, 120)])))
  assert(tee.length === 2, `bar and stem, got ${tee.length}`)
  const bar = tee.find((line) => Math.abs(last(line).x - line.start.x) > 80)
  assert(bar, 'the bar is whole')
  for (const p of flattenProfile(bar).points) near(p.y, 30, 1, 'the bar does not dip at the stem')
  const stem = tee.find((line) => line !== bar)
  assert(stem, 'stem')
  near(ends(stem)[0].x, 70, 1, 'stem place')
  near(Math.min(stem.start.y, last(stem).y), 30, 1, 'the stem reaches the bar')
}

// ── A dot is kept, specks and small marks are dropped on request ────────
{
  const image = picture(100, 100, (x, y) => Math.hypot(x - 30, y - 30) < 4 || pen(2, [at(50, 80), at(90, 80)])(x, y))
  assert(strokes(image).length === 2, 'line and dot')
  assert(strokes(image, { smallest: 15 }).length === 1, 'the dot is left out')
}

// ── Rough marks of every kind give usable lines ─────────────────────────
{
  let seed = 7
  const random = (): number => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let round = 0; round < 60; round += 1) {
    const [cols, rows] = [40 + Math.floor(random() * 60), 40 + Math.floor(random() * 60)]
    const cell = 1 + Math.floor(random() * 6)
    const density = 0.2 + random() * 0.6
    const cells = Float32Array.from({ length: 10000 }, random)
    const image = picture(cols, rows, (x, y) => cells[Math.floor(x / cell) + Math.floor(y / cell) * 100] < density, false)
    const result = traceCenterlines(image, { ...SETTINGS, width: cols, smoothing: round % 11 })
    if (!result.ok) continue
    for (const { profile } of result.outlines) {
      assert(profile.segments.length > 0, `round ${round}: a line has segments`)
      for (const p of [profile.start, ...flattenProfile(profile).points]) {
        assert(p.x > -3 && p.x < cols + 3 && p.y > -3 && p.y < rows + 3, `round ${round}: ${p.x}, ${p.y} is in the picture`)
      }
    }
  }
}

// ── Dense shading and patterns stay on the ink, without long false lines ─
{
  // Hatching both ways, close enough that every fork is near the next.
  const hatch = (x: number, y: number): boolean => x > 20 && x < 180 && y > 20 && y < 180 && ((x + y * 0.3) % 7 < 3 || (y - x * 0.2 + 200) % 8 < 3)
  const image = picture(200, 200, hatch)
  for (const line of strokes(image, { smoothing: 1 })) {
    const { points } = flattenProfile(line)
    points.slice(1).forEach((b, i) => {
      const a = points[i]
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y))
      for (let k = 0; k <= steps; k += 1) {
        const [x, y] = [a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps]
        const inked = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].some(([dx, dy]) => image.gray[Math.floor(y + dy) * 200 + Math.floor(x + dx)] < 0.5)
        assert(inked, `a line crosses bare paper at ${x.toFixed(1)}, ${y.toFixed(1)}`)
      }
      assert(steps < 60 || hatch((a.x + b.x) / 2, (a.y + b.y) / 2), 'long lines follow a stroke')
    })
  }
}

// ── Finished size, and refusals ─────────────────────────────────────────
{
  const image = picture(100, 50, pen(2, [at(20, 25), at(80, 25)]))
  const [line] = strokes(image, { width: 200 })
  near(ends(line)[1].x, 160, 6, 'scaled to the finished width')
  near(line.start.y, 50, 2, 'scaled height')
  const reason = (dark: (x: number, y: number) => boolean, patch: Partial<CenterlineSettings> = {}) => {
    const result = traceCenterlines(picture(300, 300, dark), { ...SETTINGS, ...patch })
    return result.ok ? 'ok' : result.reason
  }
  assert(reason(() => false) === 'empty', 'blank')
  assert(reason(() => true, { width: 0 }) === 'invalid-size', 'no width')
  assert(reason((x, y) => x % 8 < 4 && y % 8 < 4) === 'too-many', 'noise')
}

// ── A large solid area finishes quickly ─────────────────────────────────
{
  const started = Date.now()
  strokes(picture(1500, 1500, (x, y) => x > 100 && x < 1400 && y > 100 && y < 1300, false))
  assert(Date.now() - started < 8000, `took ${Date.now() - started} ms`)
}

// ── Blurred and faint strokes are found by their shape ──────────────────
{
  // A ring and a line in three strengths under a shadow, all out of focus.
  const ring = Array.from({ length: 41 }, (_, i) => at(60 + 14 * Math.cos((i * Math.PI) / 20), 40 + 14 * Math.sin((i * Math.PI) / 20)))
  const drawn = picture(240, 80, pen(2, ring, [at(100, 20), at(140, 60)], [at(160, 20), at(200, 60)]))
  const { cols, rows } = drawn
  const gray = new Float32Array(drawn.gray.length)
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      let [sum, total] = [0, 0]
      for (let v = -12; v <= 12; v += 1) {
        for (let u = -12; u <= 12; u += 1) {
          const weight = Math.exp(-(u * u + v * v) / 32)
          sum += (1 - drawn.gray[Math.min(rows - 1, Math.max(0, y + v)) * cols + Math.min(cols - 1, Math.max(0, x + u))]) * weight
          total += weight
        }
      }
      gray[y * cols + x] = 0.95 - 0.3 * (x / cols) - (sum / total) * (x < 90 ? 0.8 : x < 150 ? 0.5 : 0.3)
    }
  }
  const image = { ...drawn, gray }
  const threshold = suggestCutoff(image, { crop: null, contrast: 0, invert: false, soft: true })
  const found = strokes(image, { soft: true, threshold })
  assert(found.length === 3, `ring and two lines, got ${found.length}`)
  assert(found.filter(({ closed }) => closed).length === 1, 'the ring stays open inside')
  for (const line of found.filter(({ closed }) => !closed)) {
    const x = line.start.x < 150 ? 100 : 160
    for (const p of flattenProfile(line).points) assert(segmentDistance(p, at(x - 5, 15), at(x + 45, 65)) < 1, 'on the middle')
  }
}

console.log('traceCenterlines tests passed')
