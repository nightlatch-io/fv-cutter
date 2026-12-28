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


/** Run with: npx tsx src/sketch/outlineTools.test.ts */

import { circleProfile, getProfileBounds, polygonProfile, rectProfile, sampleProfilePoints, type Point, type SketchProfile } from '../types/project'
import { boundaryOf, parallelLine } from './boundary'
import { shapeCorners } from './corners'
import { textureLines, textureTooFine } from './lineTexture'
import { INCH_SCALE, cutArea, cutLine, joinArea } from './outlineArea'
import { freehandOutline, refitOutline } from './refit'
import { pointOnSegment } from './segmentParts'
import { trimAt } from './trimOutline'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`)
}
const near = (a: number, b: number, tolerance: number, message: string): void => assert(Math.abs(a - b) <= tolerance, `${message}: ${a} is not ${b}`)
const p = (x: number, y: number): Point => ({ x, y })
const line = (...points: Point[]): SketchProfile => ({ start: points[0], segments: points.slice(1).map((to) => ({ type: 'line', to })), closed: false })
const fine = (profile: SketchProfile): Point[] => profile.segments.flatMap((segment, i) => {
  const from = i === 0 ? profile.start : profile.segments[i - 1].to
  return Array.from({ length: 100 }, (_, step) => pointOnSegment(from, segment, step / 100))
})
const area = (profile: SketchProfile): number => Math.abs(fine(profile).reduce((sum, a, i, all) => {
  const b = all[(i + 1) % all.length]
  return sum + a.x * b.y - b.x * a.y
}, 0) / 2)
const bounds = (profile: SketchProfile): number[] => { const { minX, minY, maxX, maxY } = getProfileBounds(profile); return [minX, minY, maxX, maxY] }
const isBox = (profile: SketchProfile, box: number[], tolerance: number, message: string): void => bounds(profile).forEach((value, i) => near(value, box[i], tolerance, message))
const kinds = (profile: SketchProfile): string => profile.segments.map(({ type }) => type).join()

// ── Areas ──────────────────────────────────────────────────
for (const scale of [1, INCH_SCALE]) {
  const s = (value: number): number => value * scale
  const disc = { outlines: [circleProfile(0, 0, s(10))], evenOdd: false }
  const half = { outlines: [rectProfile(0, s(-20), s(20), s(40))], evenOdd: false }
  const [inside] = cutArea(disc, half, scale)
  near(area(inside) / scale ** 2, 50 * Math.PI, 0.05, 'half the disc is left')
  assert(inside.segments.every(({ type }) => type !== 'bezier') && inside.segments.length <= 4, `an arc stays an arc: ${kinds(inside)}`)
  const [outside] = cutArea(disc, half, scale, 'outside')
  near(bounds(outside)[2] / scale, 0, 1e-3, 'and the other half is what lies outside')
  const through = cutLine(line(p(s(-20), 0), p(s(20), 0)), disc, scale, 'outside')
  assert(through.length === 2, 'a line through a disc leaves two ends outside')
  const [ring] = joinArea({ outlines: [rectProfile(0, 0, s(10), s(10)), rectProfile(s(5), 0, s(10), s(10))], evenOdd: false }, scale)
  isBox(ring, [0, 0, s(15), s(10)], 1e-3 * scale, 'joined boxes')
}

// ── Boundaries ─────────────────────────────────────────────
{
  const pair = [rectProfile(0, 0, 10, 10), rectProfile(20, 0, 10, 10)]
  assert(boundaryOf(pair, 'around', 2).length === 2, 'far shapes keep their own')
  const [together, ...more] = boundaryOf(pair, 'around', 6)
  assert(more.length === 0, 'near ones share it')
  isBox(together, [-6, -6, 36, 16], 0.03, 'and it is as far away as asked')
  assert(together.segments.length < 40, `the round corners are curves, got ${together.segments.length} pieces`)
  isBox(boundaryOf(pair, 'band', 0)[0], [0, 0, 30, 10], 1e-6, 'a band spans both')
  isBox(boundaryOf([circleProfile(0, 0, 5)], 'box', 1)[0], [-6, -6, 6, 6], 0.01, 'a box')
  assert(boundaryOf([rectProfile(0, 0, 30, 30), circleProfile(15, 15, 5)], 'around', 1).length === 1, 'openings do not get one')
  assert(boundaryOf([line(p(0, 0), p(10, 0))], 'around', 2).length === 1, 'a line can have a boundary')
  assert(boundaryOf([rectProfile(0, 0, 10, 10)], 'around', -6).length === 0, 'nothing is left inside')
  const inch = boundaryOf([circleProfile(0, 0, 1)], 'around', 0.25, INCH_SCALE)[0]
  near(area(inch), Math.PI * 1.25 ** 2, 0.003, 'inches are as exact')
}
{
  const bend = line(p(0, 0), p(20, 0), p(20, 20))
  const left = parallelLine(bend, 3)!
  near(left.start.y, -3, 1e-3, 'left of a line to the right is up')
  const last = left.segments.at(-1)!.to
  near(last.x, 23, 1e-3, 'and stays on that side round the bend')
  near(last.y, 20, 1e-3, 'to its end')
  const right = parallelLine(bend, -3)!
  near(right.start.y, 3, 1e-3, 'the other side')
  near(getProfileBounds(right).maxX, 17, 1e-2, 'inside the bend')
}

// ── Corners ────────────────────────────────────────────────
{
  const box = rectProfile(0, 0, 40, 20)
  const make = (style: Parameters<typeof shapeCorners>[1]['style'], which: 'outer' | 'inner' | 'all' = 'all') => shapeCorners(box, { style, size: 3, which })
  near(area(make('round').profile), 800 - (4 - Math.PI) * 9, 0.05, 'rounded')
  near(area(make('scoop').profile), 800 - Math.PI * 9, 0.05, 'scooped')
  near(area(make('chamfer').profile), 800 - 18, 0.01, 'cut')
  const bones = make('dogbone')
  assert(bones.changed === 4, 'every corner is relieved')
  // The bit's circle passes through the corner, so a square part goes in.
  const reach = 3 * (Math.SQRT2 - 1) / Math.SQRT2
  isBox(bones.profile, [-reach, -reach, 40 + reach, 20 + reach].map((v) => v), 0.02, 'dog-bones reach past the sides')
  isBox(make('tbone').profile, [0, -3, 40, 23], 0.02, 'T-bones run along the long sides')
  assert(make('dogbone', 'inner').changed === 0, 'a box has no corners that point in')
  const ell = polygonProfile([p(0, 0), p(30, 0), p(30, 10), p(10, 10), p(10, 30), p(0, 30)])
  assert(shapeCorners(ell, { style: 'round', size: 2, which: 'inner' }).changed === 1 && shapeCorners(ell, { style: 'round', size: 2, which: 'outer' }).changed === 5, 'an L has one corner that points in')
  const tight = shapeCorners(rectProfile(0, 0, 4, 40), { style: 'round', size: 3, which: 'all' })
  assert(tight.changed === 0 && tight.skipped === 4, 'corners without room are left and counted')
  assert(shapeCorners(line(p(0, 0), p(10, 0), p(10, 10)), { style: 'round', size: 4, which: 'all' }).changed === 1, 'an open line has corners too')
}

// ── Scissors ───────────────────────────────────────────────
{
  const outline = (id: string, profile: SketchProfile, editable = true) => ({ id, profile, editable })
  const two = [outline('a', rectProfile(0, 0, 20, 20)), outline('b', circleProfile(20, 10, 5))]
  const arc = trimAt(two, p(15.2, 10), 1)!
  assert(arc.id === 'b' && arc.left.length === 1, 'the part of the circle inside the box goes')
  near(getProfileBounds(arc.left[0]).minX, 20, 1e-4, 'cut exactly at the side')
  const side = trimAt(two, p(20, 10), 1)!
  assert(side.id === 'a' && side.left.length === 1 && !side.left[0].closed, 'the side between the crossings goes')
  near(side.left[0].start.y + side.left[0].segments.at(-1)!.to.y, 20, 1e-3, 'at both')
  const cross = [outline('h', line(p(0, 0), p(10, 0))), outline('v', line(p(5, -5), p(5, 5)), false)]
  assert(trimAt(cross, p(8, 0.1), 1)!.left.length === 1, 'the end of a line')
  assert(trimAt(cross, p(5, 4), 0.5) === null, 'locked outlines are not cut')
  assert(trimAt(cross, p(5, 40), 1) === null, 'nothing near')
  assert(trimAt([outline('one', circleProfile(0, 0, 5))], p(5, 0), 1)!.left.length === 0, 'a lone outline goes whole')
}

// ── Texture ────────────────────────────────────────────────
{
  const texture = { spacing: 2, waveLength: 10, swing: 1, angle: 30, variation: 40 }
  const lines = textureLines([rectProfile(0, 0, 50, 30), circleProfile(25, 15, 8)], texture)
  assert(lines.length > 20, 'rows fill the box')
  for (const at of lines.flatMap((entry) => sampleProfilePoints(entry, 8))) {
    assert(at.x > -0.01 && at.x < 50.01 && at.y > -0.01 && at.y < 30.01, 'inside the outline')
    assert(Math.hypot(at.x - 25, at.y - 15) > 7.98, 'and outside the opening')
  }
  assert(JSON.stringify(lines) === JSON.stringify(textureLines([rectProfile(0, 0, 50, 30), circleProfile(25, 15, 8)], texture)), 'the same settings draw the same texture')
  assert(textureTooFine([rectProfile(0, 0, 500, 300)], { ...texture, spacing: 0.01 }), 'a texture nobody could cut is refused')
}

// ── Refit and freehand ─────────────────────────────────────
{
  const jagged: SketchProfile = polygonProfile(Array.from({ length: 90 }, (_, i) => p(Math.cos((i / 45) * Math.PI) * 20, Math.sin((i / 45) * Math.PI) * 20)))
  for (const kind of ['curves', 'arcs', 'lines'] as const) {
    const result = refitOutline(jagged, kind, { tolerance: 0.2, cornerAngle: 45 })
    assert(result.closed && result.segments.length < 45, `${kind}: fewer pieces, got ${result.segments.length}`)
    near(area(result), Math.PI * 400, 25, `${kind}: the same circle`)
    if (kind !== 'curves') assert(!kinds(result).includes('bezier'), `${kind} only`)
  }
  near(area(refitOutline(circleProfile(0, 0, 10), 'lines', { tolerance: 0.05, cornerAngle: 45 })), 100 * Math.PI, 3, 'a circle as lines')
  const shaky = Array.from({ length: 100 }, (_, i) => p(i, Math.sin(i / 12) * 15 + (i % 2 ? 0.3 : -0.3)))
  const drawn = freehandOutline(shaky, 1, 3)!
  assert(!drawn.closed && drawn.segments.length < 12, `the shake is gone, got ${drawn.segments.length}`)
  const loop = freehandOutline(Array.from({ length: 80 }, (_, i) => p(Math.cos(i / 12.8) * 20, Math.sin(i / 12.8) * 20)), 0.5, 3)!
  assert(loop.closed, 'ends that nearly meet close')
  assert(freehandOutline([p(0, 0)], 1, 1) === null, 'a click is not a line')
}

console.log('outlineTools tests passed')
