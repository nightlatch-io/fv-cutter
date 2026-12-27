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
 * Bends outlines. A distortion maps the box round the selection onto a shape
 * with four curved sides (`envelopeMap`) or onto drawn lines (`lineMap`);
 * `mapProfile` pushes an outline through the map and returns curves, not a
 * cloud of short lines.
 */

import type { Point, Segment, SketchProfile } from '../types/project'
import { measureProfilePath, type ProfilePathMeasure } from './featureDistribution'

export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** A side of the envelope: a cubic from one corner to the next. */
export type EnvelopeSide = 'top' | 'right' | 'bottom' | 'left'

/** Corners run top left, top right, bottom right, bottom left. Each side has two handles, left to right or top to bottom. */
export interface Envelope {
  corners: [Point, Point, Point, Point]
  sides: Record<EnvelopeSide, [Point, Point]>
}

export type EnvelopePreset = 'arch' | 'bulge' | 'wave' | 'taper' | 'grow' | 'slant'
export const ENVELOPE_PRESETS: readonly EnvelopePreset[] = ['arch', 'bulge', 'wave', 'taper', 'grow', 'slant']

export type PointMap = (point: Point) => Point

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

function cubic(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const s = 1 - t
  const [wa, wb, wc, wd] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]
  return { x: a.x * wa + b.x * wb + c.x * wc + d.x * wd, y: a.y * wa + b.y * wb + c.y * wc + d.y * wd }
}

/** A box with no width or height gets a little, so a single straight line can be bent too. */
export function usableBox(box: Box): Box {
  const size = Math.max(box.maxX - box.minX, box.maxY - box.minY, 1e-6)
  const pad = size * 0.05
  const thinX = box.maxX - box.minX < size * 1e-6 ? pad : 0
  const thinY = box.maxY - box.minY < size * 1e-6 ? pad : 0
  return { minX: box.minX - thinX, maxX: box.maxX + thinX, minY: box.minY - thinY, maxY: box.maxY + thinY }
}

/** The ends of each side, in the direction its handles run. */
export function sideEnds(envelope: Envelope, side: EnvelopeSide): [Point, Point] {
  const [tl, tr, br, bl] = envelope.corners
  return { top: [tl, tr], right: [tr, br], bottom: [bl, br], left: [tl, bl] }[side] as [Point, Point]
}

function straightSides(corners: Envelope['corners']): Envelope {
  const [tl, tr, br, bl] = corners
  const thirds = (a: Point, b: Point): [Point, Point] => [lerp(a, b, 1 / 3), lerp(a, b, 2 / 3)]
  return { corners, sides: { top: thirds(tl, tr), right: thirds(tr, br), bottom: thirds(bl, br), left: thirds(tl, bl) } }
}

/** The preset at `amount` percent; 0 leaves the box as it is and a negative amount bends the other way. */
export function presetEnvelope(box: Box, preset: EnvelopePreset, amount: number): Envelope {
  const { minX, minY, maxX, maxY } = usableBox(box)
  const k = amount / 100
  const w = maxX - minX
  const h = maxY - minY
  const corners: Envelope['corners'] = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }]
  const [tl, tr, , bl] = corners
  if (preset === 'taper') {
    tl.x += (w * k) / 2
    tr.x -= (w * k) / 2
  } else if (preset === 'slant') {
    tl.x += w * k * 0.5
    tr.x += w * k * 0.5
  } else if (preset === 'grow') {
    tl.y += (h * k) / 2
    bl.y -= (h * k) / 2
  }
  const envelope = straightSides(corners)
  // The bend is limited by the width, so a long line of text does not turn into a hairpin.
  const lift = Math.min(h, w / 2) * k
  const { top, bottom } = envelope.sides
  if (preset === 'arch') {
    for (const handle of [...top, ...bottom]) handle.y -= lift
  } else if (preset === 'bulge') {
    for (const handle of top) handle.y -= lift * 0.7
    for (const handle of bottom) handle.y += lift * 0.7
  } else if (preset === 'wave') {
    for (const [first, second] of [top, bottom]) {
      first.y -= lift
      second.y += lift
    }
  }
  return envelope
}

/** Moving a corner takes the ends of its two sides along, so the sides keep their bend. */
export function moveCorner(envelope: Envelope, index: number, to: Point): Envelope {
  const from = envelope.corners[index]
  const dx = to.x - from.x
  const dy = to.y - from.y
  const corners = envelope.corners.map((corner, i) => (i === index ? { ...to } : corner)) as Envelope['corners']
  const sides = { ...envelope.sides }
  // [side, which handle is beside this corner]
  const beside: [EnvelopeSide, 0 | 1][][] = [
    [['top', 0], ['left', 0]], [['top', 1], ['right', 0]], [['bottom', 1], ['right', 1]], [['bottom', 0], ['left', 1]],
  ]
  for (const [side, near] of beside[index]) {
    sides[side] = sides[side].map((handle, i) => {
      const share = i === near ? 2 / 3 : 1 / 3
      return { x: handle.x + dx * share, y: handle.y + dy * share }
    }) as [Point, Point]
  }
  return { corners, sides }
}

export function moveHandle(envelope: Envelope, side: EnvelopeSide, index: 0 | 1, to: Point): Envelope {
  const handles = envelope.sides[side].map((handle, i) => (i === index ? { ...to } : handle)) as [Point, Point]
  return { ...envelope, sides: { ...envelope.sides, [side]: handles } }
}

/** A Coons patch: the inside follows all four sides. */
export function envelopeMap(rawBox: Box, envelope: Envelope): PointMap {
  const box = usableBox(rawBox)
  const [tl, tr, br, bl] = envelope.corners
  const at = (side: EnvelopeSide, t: number): Point => {
    const [a, d] = sideEnds(envelope, side)
    return cubic(a, envelope.sides[side][0], envelope.sides[side][1], d, t)
  }
  return (point) => {
    const u = (point.x - box.minX) / (box.maxX - box.minX)
    const v = (point.y - box.minY) / (box.maxY - box.minY)
    const across = lerp(at('top', u), at('bottom', u), v)
    const down = lerp(at('left', v), at('right', v), u)
    const flat = lerp(lerp(tl, tr, u), lerp(bl, br, u), v)
    return { x: across.x + down.x - flat.x, y: across.y + down.y - flat.y }
  }
}

interface Rail {
  path: ProfilePathMeasure
  reversed: boolean
}

/** A drawn line read from left to right (or top to bottom for an upright one). */
function rail(profile: SketchProfile): Rail | null {
  const path = measureProfilePath(profile)
  if (!path) return null
  const first = path.at(0).point
  const last = path.at(path.length).point
  const dx = last.x - first.x
  const dy = last.y - first.y
  return { path, reversed: Math.abs(dx) >= Math.abs(dy) ? dx < 0 : dy < 0 }
}

function railAt({ path, reversed }: Rail, u: number): { point: Point; tangent: Point } {
  const along = Math.min(1, Math.max(0, u))
  const found = path.at((reversed ? 1 - along : along) * path.length)
  const tangent = reversed ? { x: -found.tangent.x, y: -found.tangent.y } : found.tangent
  // Past either end the line carries on straight.
  const over = (u - along) * path.length
  return { point: { x: found.point.x + tangent.x * over, y: found.point.y + tangent.y * over }, tangent }
}

/**
 * One line: the bottom of the box sits on it and heights stay true.
 * Two lines: the box fills the space between them.
 */
export function lineMap(rawBox: Box, lines: readonly SketchProfile[]): PointMap | null {
  const box = usableBox(rawBox)
  const rails = lines.map(rail)
  if (rails.length < 1 || rails.length > 2 || rails.some((entry) => entry === null)) return null
  const [first, second] = rails as Rail[]
  const u = (point: Point): number => (point.x - box.minX) / (box.maxX - box.minX)
  if (!second) {
    return (point) => {
      const { point: at, tangent } = railAt(first, u(point))
      const height = box.maxY - point.y
      return { x: at.x + tangent.y * height, y: at.y - tangent.x * height }
    }
  }
  const middle = (entry: Rail): Point => railAt(entry, 0.5).point
  const [top, bottom] = middle(first).y <= middle(second).y ? [first, second] : [second, first]
  return (point) => lerp(railAt(top, u(point)).point, railAt(bottom, u(point)).point, (point.y - box.minY) / (box.maxY - box.minY))
}

type Curve = (t: number) => Point

function segmentCurve(start: Point, segment: Segment): { curve: Curve; pieces: number } {
  if (segment.type === 'line') return { curve: (t) => lerp(start, segment.to, t), pieces: 1 }
  if (segment.type === 'bezier') return { curve: (t) => cubic(start, segment.control1, segment.control2, segment.to, t), pieces: 1 }
  const { center } = segment
  const radius = distance(start, center)
  const from = Math.atan2(start.y - center.y, start.x - center.x)
  let sweep = segment.type === 'circle'
    ? Math.PI * 2 * (segment.clockwise ? -1 : 1)
    : Math.atan2(segment.to.y - center.y, segment.to.x - center.x) - from
  if (segment.type === 'arc') {
    if (segment.clockwise && sweep > 0) sweep -= Math.PI * 2
    if (!segment.clockwise && sweep < 0) sweep += Math.PI * 2
  }
  return {
    curve: (t) => ({ x: center.x + Math.cos(from + sweep * t) * radius, y: center.y + Math.sin(from + sweep * t) * radius }),
    pieces: Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9)),
  }
}

const MAX_SPLITS = 6

/** Distance from `p` to the cubic, looking near `t`: the two curves may run at different speeds. */
function distanceToCubic(a: Point, b: Point, c: Point, d: Point, p: Point, t: number): number {
  let at = t
  for (let i = 0; i < 3; i += 1) {
    const here = cubic(a, b, c, d, at)
    const ahead = cubic(a, b, c, d, at + 1e-4)
    const speed = { x: (ahead.x - here.x) / 1e-4, y: (ahead.y - here.y) / 1e-4 }
    const square = speed.x * speed.x + speed.y * speed.y
    if (square > 0) at = Math.min(1, Math.max(0, at + ((p.x - here.x) * speed.x + (p.y - here.y) * speed.y) / square))
  }
  return distance(cubic(a, b, c, d, at), p)
}

function fitCurve(curve: Curve, from: number, to: number, tolerance: number, splits: number, out: Segment[]): void {
  const span = to - from
  const step = span * 1e-4
  const a = curve(from)
  const d = curve(to)
  const near = curve(from + step)
  const far = curve(to - step)
  const reach = span / 3 / step
  const leave = { x: (near.x - a.x) * reach, y: (near.y - a.y) * reach }
  const arrive = { x: (d.x - far.x) * reach, y: (d.y - far.y) * reach }
  // Lengthen or shorten both handles so the curve also passes through the middle.
  const middleAt = curve((from + to) / 2)
  const pull = { x: (3 / 8) * (leave.x - arrive.x), y: (3 / 8) * (leave.y - arrive.y) }
  const weight = pull.x * pull.x + pull.y * pull.y
  const wanted = weight > 1e-18 ? ((middleAt.x - (a.x + d.x) / 2) * pull.x + (middleAt.y - (a.y + d.y) / 2) * pull.y) / weight : 1
  const scale = Math.min(1.5, Math.max(0.5, wanted))
  const b = { x: a.x + leave.x * scale, y: a.y + leave.y * scale }
  const c = { x: d.x - arrive.x * scale, y: d.y - arrive.y * scale }
  const samples = [0.2, 0.4, 0.5, 0.6, 0.8].map((t) => ({ t, at: curve(from + span * t) }))

  const length = distance(a, d)
  const straight = length > 0 && [b, c, ...samples.map(({ at }) => at)].every((p) => (
    Math.abs((p.x - a.x) * (d.y - a.y) - (p.y - a.y) * (d.x - a.x)) / length <= tolerance * 0.1
  ))
  if (straight) {
    out.push({ type: 'line', to: d })
    return
  }
  const fits = samples.every(({ t, at }) => distanceToCubic(a, b, c, d, at, t) <= tolerance)
  if (fits || splits >= MAX_SPLITS) {
    out.push({ type: 'bezier', control1: b, control2: c, to: d })
    return
  }
  const middle = (from + to) / 2
  fitCurve(curve, from, middle, tolerance, splits + 1, out)
  fitCurve(curve, middle, to, tolerance, splits + 1, out)
}

/** The outline seen through `map`, within `tolerance` of the exact shape. */
export function mapProfile(profile: SketchProfile, map: PointMap, tolerance: number): SketchProfile {
  const segments: Segment[] = []
  let current = profile.start
  for (const segment of profile.segments) {
    const { curve, pieces } = segmentCurve(current, segment)
    const mapped: Curve = (t) => map(curve(t))
    for (let i = 0; i < pieces; i += 1) fitCurve(mapped, i / pieces, (i + 1) / pieces, tolerance, 0, segments)
    current = segment.type === 'circle' ? current : segment.to
  }
  const start = map(profile.start)
  const last = segments.at(-1)
  if (profile.closed && last && distance(last.to, start) <= tolerance) last.to = { ...start }
  return { start, segments, closed: profile.closed }
}
