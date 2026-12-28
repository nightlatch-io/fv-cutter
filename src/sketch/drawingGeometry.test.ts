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

/** Run with: npx tsx src/sketch/drawingGeometry.test.ts */

import { circleProfile, getProfileBounds, polygonProfile, rectProfile, sampleProfilePoints, type Point, type SketchProfile } from '../types/project'
import { envelopeMap, lineMap, mapProfile, moveCorner, moveHandle, presetEnvelope, ENVELOPE_PRESETS } from './distort'
import { smoothOutline } from './smoothOutline'
import { checkOutlines, findCrossing, repairOutlines, type CheckedOutline } from './outlineCheck'
import { reverseOpenProfile } from '../store/helpers/profileEdit'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}
const near = (a: number, b: number, tolerance: number, message: string): void => assert(Math.abs(a - b) <= tolerance, `${message}: ${a} is not ${b}`)
const line = (...points: Point[]): SketchProfile => ({ start: points[0], segments: points.slice(1).map((to) => ({ type: 'line', to })), closed: false })
const p = (x: number, y: number): Point => ({ x, y })

// ── Distort ────────────────────────────────────────────────
const box = { minX: 10, minY: 20, maxX: 110, maxY: 60 }
for (const preset of ENVELOPE_PRESETS) {
  const map = envelopeMap(box, presetEnvelope(box, preset, 0))
  for (const at of [p(10, 20), p(47, 33), p(110, 60)]) {
    near(map(at).x, at.x, 1e-9, `${preset} at 0 keeps x`)
    near(map(at).y, at.y, 1e-9, `${preset} at 0 keeps y`)
  }
}
{
  const arch = presetEnvelope(box, 'arch', 100)
  const bent = mapProfile(rectProfile(10, 20, 100, 40), envelopeMap(box, arch), 0.01)
  assert(bent.closed && bent.segments.filter((s) => s.type === 'bezier').length >= 2, 'long sides turn into curves')
  assert(bent.segments.length <= 12, `a bent rectangle needs few curves, got ${bent.segments.length}`)
  near(getProfileBounds(bent).minY, 20 - 40 * 0.75, 0.1, 'the middle of the top rises')
  near(bent.start.x, 10, 1e-9, 'corners stay')
  // The curves follow the exact map, not just its ends.
  const exact = Array.from({ length: 200 }, (_, i) => envelopeMap(box, arch)(p(10 + i / 2, 20)))
  const drawn = sampleProfilePoints(bent, 200)
  for (const at of exact) assert(drawn.some((q) => Math.hypot(q.x - at.x, q.y - at.y) < 0.4), 'curve follows the map')

  const moved = envelopeMap(box, moveCorner(presetEnvelope(box, 'arch', 0), 1, p(130, 0)))
  near(moved(p(110, 20)).x, 130, 1e-9, 'a moved corner takes the box corner along')
  near(moved(p(60, 20)).y, 10, 1e-9, 'its sides stay straight')
  const pulled = envelopeMap(box, moveHandle(presetEnvelope(box, 'arch', 0), 'bottom', 0, p(40, 90)))
  assert(pulled(p(43, 60)).y > 65, 'a pulled handle bends its side')
  near(pulled(p(43, 20)).y, 20, 1e-9, 'and leaves the opposite side alone')
}
{
  const circle = mapProfile(circleProfile(60, 40, 15), envelopeMap(box, presetEnvelope(box, 'slant', 50)), 0.01)
  assert(circle.closed && circle.segments.length === 4 && circle.segments.every((s) => s.type === 'bezier'), 'a circle becomes four curves')
  const last = circle.segments[3].to
  assert(last.x === circle.start.x && last.y === circle.start.y, 'and still closes exactly')
}
{
  // One line: the baseline lands on it, drawn in either direction.
  const slope = [p(0, 0), p(100, 100)]
  for (const guide of [line(...slope), line(...[...slope].reverse())]) {
    const map = lineMap(box, [guide])!
    near(map(p(10, 60)).x, 0, 1e-9, 'bottom left starts the line')
    near(map(p(110, 60)).y, 100, 1e-9, 'bottom right ends it')
    const up = map(p(10, 20))
    assert(up.x > 0 && up.y < 0, 'the top is above the line')
    near(Math.hypot(up.x, up.y), 40, 1e-9, 'at full height')
  }
  const between = lineMap(box, [line(p(0, 50), p(200, 50)), line(p(200, 10), p(0, 0))])!
  near(between(p(10, 20)).y, 0, 1e-9, 'the upper line is the top whichever was picked first')
  near(between(p(110, 60)).y, 50, 1e-9, 'the lower line is the bottom')
  assert(lineMap(box, []) === null, 'needs a line')
}
{
  const flat = { minX: 0, maxX: 50, minY: 5, maxY: 5 }
  const bent = mapProfile(line(p(0, 5), p(50, 5)), envelopeMap(flat, presetEnvelope(flat, 'arch', 100)), 0.01)
  assert(bent.segments.every((s) => Number.isFinite(s.to.x) && Number.isFinite(s.to.y)), 'a flat line can be bent')
}

// ── Smooth ─────────────────────────────────────────────────
const settings = { tolerance: 0.3, cornerAngle: 50 }
{
  const facets = polygonProfile(Array.from({ length: 64 }, (_, i) => p(50 * Math.cos((i * Math.PI) / 32), 50 * Math.sin((i * Math.PI) / 32))))
  const round = smoothOutline(facets, settings)
  assert(round.closed && round.segments.length <= 8, `64 facets become a few curves, got ${round.segments.length}`)
  for (const q of sampleProfilePoints(round, 40)) near(Math.hypot(q.x, q.y), 50, 0.5, 'still the same circle')

  const octagon = polygonProfile(Array.from({ length: 8 }, (_, i) => p(50 * Math.cos((i * Math.PI) / 4), 50 * Math.sin((i * Math.PI) / 4))))
  const rounder = smoothOutline(octagon, settings)
  assert(rounder.segments.some((s) => s.type === 'bezier'), 'an octagon is rounded')
  for (const q of sampleProfilePoints(rounder, 40)) near(Math.hypot(q.x, q.y), 50, 2, 'through its corners')
  const same = smoothOutline(octagon, { tolerance: 0.3, cornerAngle: 30 })
  assert(same.segments.length === 8 && same.segments.every((s) => s.type === 'line'), 'unless its corners count as corners')
}
{
  const square = smoothOutline(rectProfile(0, 0, 40, 20), settings)
  assert(square.segments.length === 4 && square.segments.every((s) => s.type === 'line'), 'a rectangle is left alone')
  // A rectangle with faceted round corners keeps its sides and gets real curves.
  const corners: Point[] = []
  for (const [cx, cy, from] of [[90, 10, -90], [90, 40, 0], [10, 40, 90], [10, 10, 180]]) {
    for (let i = 0; i <= 8; i += 1) {
      const a = ((from + (i * 90) / 8) * Math.PI) / 180
      corners.push(p(cx + 10 * Math.cos(a), cy + 10 * Math.sin(a)))
    }
  }
  const plate = smoothOutline(polygonProfile(corners), settings)
  assert(plate.segments.filter((s) => s.type === 'line').length === 4, `four straight sides, got ${plate.segments.map((s) => s.type)}`)
  assert(plate.segments.length <= 12, `and few curves, got ${plate.segments.length}`)
  const bounds = getProfileBounds(plate)
  near(bounds.maxX, 100, 0.3, 'same width')
  near(bounds.maxY, 50, 0.3, 'same height')
}
{
  const steps = line(...Array.from({ length: 81 }, (_, i) => p(Math.ceil(i / 2), Math.floor(i / 2))))
  const slope = smoothOutline(steps, { tolerance: 1.5, cornerAngle: 50 })
  assert(slope.segments.length <= 3, `stairs become a slope, got ${slope.segments.length}`)
  assert(!slope.closed && slope.start.x === 0 && slope.segments.at(-1)!.to.x === 40, 'ends stay put')
  const wave = line(...Array.from({ length: 101 }, (_, i) => p(i, 10 * Math.sin(i / 10))))
  const flow = smoothOutline(wave, settings)
  assert(flow.segments.length <= 12, `a wave needs few curves, got ${flow.segments.length}`)
  for (const q of sampleProfilePoints(flow, 40)) near(q.y, 10 * Math.sin(q.x / 10), 0.4, 'and keeps its shape')
}
{
  const circle = circleProfile(0, 0, 10)
  assert(smoothOutline(circle, settings) === circle, 'a true circle is left alone')
}

// ── Check outlines ─────────────────────────────────────────
const outline = (id: string, profile: SketchProfile, role = 'line', editable = true): CheckedOutline => ({ id, profile, role, editable })
const limits = { maxGap: 0.5, tolerance: 0.01 }
{
  const good = [outline('a', rectProfile(0, 0, 10, 10), 'add'), outline('b', circleProfile(30, 30, 5), 'add'), outline('c', rectProfile(5, 5, 10, 10), 'add')]
  assert(checkOutlines(good, limits).length === 0, 'sound outlines raise nothing')
}
{
  const all = [outline('u', line(p(0, 0), p(10, 0), p(10, 10), p(0, 10), p(0, 0.3)))]
  const issues = checkOutlines(all, limits)
  assert(issues.length === 1 && issues[0].kind === 'gap' && issues[0].fixable, 'a nearly closed outline is a gap')
  near(issues[0].size!, 0.3, 1e-9, 'with its width')
  const fixed = repairOutlines(all, issues, limits).changed.get('u')!
  assert(fixed.closed && checkOutlines([outline('u', fixed)], limits).length === 0, 'and can be closed')
}
{
  // Four loose sides, drawn in mixed directions, become one closed outline.
  const loose = [
    outline('top', line(p(0, 0), p(10, 0.1))), outline('right', line(p(10, 10), p(10, 0))),
    outline('bottom', line(p(10, 10.2), p(0, 10))), outline('left', line(p(0, 0), p(0, 10))),
  ]
  const { changed, removed } = repairOutlines(loose, checkOutlines(loose, limits), limits)
  assert(changed.size === 1 && removed.size === 3, `one outline is left, got ${changed.size} and ${removed.size}`)
  const [joined] = [...changed.values()]
  assert(joined.closed, 'and it is closed')
  assert(checkOutlines([outline('x', joined)], { ...limits, maxGap: 0 }).every((issue) => issue.kind !== 'crossing'), 'without crossing itself')
  const mixed = [outline('a', line(p(0, 0), p(10, 0)), 'line'), outline('b', line(p(10, 0), p(10, 10)), 'construction')]
  assert(checkOutlines(mixed, limits).every((issue) => issue.kind === 'open'), 'lines with different uses are not joined')
}
{
  const bow = polygonProfile([p(0, 0), p(10, 10), p(10, 0), p(0, 10)])
  const at = findCrossing(bow)!
  near(at.x, 5, 1e-9, 'a bow tie crosses in the middle')
  const [issue] = checkOutlines([outline('bow', bow)], limits)
  assert(issue.kind === 'crossing' && issue.fixable, 'a closed outline that crosses itself can be repaired')
  const { changed, added } = repairOutlines([outline('bow', bow)], [issue], limits)
  const parts = [changed.get('bow')!, ...added.get('bow')!.map(({ profile }) => profile)]
  assert(parts.length === 2 && parts.every((part) => part.closed && findCrossing(part) === null), 'it becomes two clean halves')
  assert(added.get('bow')!.every(({ hole }) => !hole), 'neither is an opening')
  const loop = line(p(0, 0), p(10, 10), p(10, 0), p(0, 10))
  assert(checkOutlines([outline('loop', loop)], limits).filter((entry) => entry.kind === 'crossing').every((entry) => !entry.fixable), 'a line may cross itself on purpose')
  const crossed = checkOutlines([outline('a', rectProfile(0, 0, 10, 10)), outline('b', rectProfile(5, 5, 10, 10)), outline('c', rectProfile(40, 0, 5, 5))], { ...limits, overlaps: true })
  assert(crossed.length === 1 && crossed[0].kind === 'overlap' && crossed[0].ids.join() === 'a,b', 'outlines that cross each other are named once')
  assert(findCrossing(circleProfile(0, 0, 5)) === null, 'a circle does not cross itself')
}
{
  const square = rectProfile(0, 0, 10, 10)
  const all = [outline('one', square, 'add'), outline('two', { ...reverseOpenProfile(square), closed: true }, 'add'), outline('three', square, 'subtract')]
  const issues = checkOutlines(all, limits)
  assert(issues.length === 1 && issues[0].ids.join() === 'one,two', 'doubles are found whichever way they run, but not across uses')
  assert(repairOutlines(all, issues, limits).removed.get('two') === 'one', 'the later one goes')
  // The same box, a different shape.
  const diamond = polygonProfile([p(5, 0), p(10, 5), p(5, 10), p(0, 5)])
  assert(checkOutlines([outline('one', square, 'add'), outline('two', diamond, 'add')], limits).length === 0, 'same size is not the same shape')
}
{
  const dotted: SketchProfile = { ...rectProfile(0, 0, 10, 10) }
  dotted.segments = [dotted.segments[0], { type: 'line', to: { ...dotted.segments[0].to } }, ...dotted.segments.slice(1)]
  const all = [outline('d', dotted, 'add')]
  const issues = checkOutlines(all, limits)
  assert(issues.length === 1 && issues[0].kind === 'speck', 'a piece without length is a speck')
  const fixed = repairOutlines(all, issues, limits).changed.get('d')!
  assert(fixed.segments.length === 4 && fixed.closed, 'and can be dropped')
}

console.log('drawingGeometry: OK')
