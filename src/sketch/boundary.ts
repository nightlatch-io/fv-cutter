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


/** New outlines made from drawn ones: a boundary round a group of shapes, and lines beside a line. */

import ClipperLib from 'clipper-lib'
import { sampleProfilePoints, type Point, type SketchProfile } from '../types/project'
import { joinArea } from './outlineArea'
import { pointOnSegment, stepsFor } from './segmentParts'
import { smoothOutline } from './smoothOutline'

export type BoundaryKind = 'around' | 'band' | 'box'

/** Whole numbers in a millimetre for clipper. */
const GRID = 10000
/** How far an offset curve may lie from the exact one, in millimetres. */
const TOLERANCE = 0.005
const CORNER_ANGLE = 25

type Path = { X: number; Y: number }[]

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

function polyline(profile: SketchProfile, scale: number): Point[] {
  const points = [profile.start]
  let from = profile.start
  for (const segment of profile.segments) {
    const steps = stepsFor(from, segment, TOLERANCE * scale)
    for (let step = 1; step <= steps; step += 1) points.push(step === steps ? segment.to : pointOnSegment(from, segment, step / steps))
    from = segment.to
  }
  return points
}

function polygon(points: readonly Point[]): SketchProfile {
  const [start, ...rest] = points
  return { start, segments: [...rest, start].map((to) => ({ type: 'line', to: { ...to } })), closed: true }
}

/** The tightest outline without hollows, as a rubber band would lie. */
function rubberBand(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const half = (list: Point[]): Point[] => {
    const chain: Point[] = []
    for (const p of list) {
      while (chain.length >= 2) {
        const [a, b] = [chain[chain.length - 2], chain[chain.length - 1]]
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break
        chain.pop()
      }
      chain.push(p)
    }
    return chain.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.reverse())]
}

function offsetPaths(paths: { points: Point[]; closed: boolean }[], by: number, scale: number, openEnd: number): Point[][] {
  const grid = GRID / scale
  const offset = new ClipperLib.ClipperOffset(2, TOLERANCE * GRID)
  for (const { points, closed } of paths) {
    const path: Path = points.map(({ x, y }) => ({ X: Math.round(x * grid), Y: Math.round(y * grid) }))
    offset.AddPaths([path], ClipperLib.JoinType.jtRound, closed ? ClipperLib.EndType.etClosedPolygon : openEnd)
  }
  const solution = new ClipperLib.Paths()
  offset.Execute(solution, by * grid)
  return (solution as Path[]).map((path) => path.map(({ X, Y }) => ({ x: X / grid, y: Y / grid })))
}

const area = (points: readonly Point[]): number => points.reduce((sum, p, i) => {
  const next = points[(i + 1) % points.length]
  return sum + p.x * next.y - next.x * p.y
}, 0) / 2

const fitted = (profile: SketchProfile, scale: number): SketchProfile => (
  smoothOutline(profile, { tolerance: TOLERANCE * 2 * scale, cornerAngle: CORNER_ANGLE })
)

/**
 * The outer edge of the shapes, `by` away from them. Shapes whose boundaries
 * meet get one together; openings are left out.
 */
export function boundaryOf(outlines: readonly SketchProfile[], kind: BoundaryKind, by: number, scale = 1): SketchProfile[] {
  if (outlines.length === 0) return []
  if (kind === 'box') {
    const points = outlines.flatMap((outline) => polyline(outline, scale))
    const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)]
    const low = (values: number[]): number => values.reduce((a, b) => Math.min(a, b)) - by
    const high = (values: number[]): number => values.reduce((a, b) => Math.max(a, b)) + by
    const [left, right, top, bottom] = [low(xs), high(xs), low(ys), high(ys)]
    if (right - left <= 0 || bottom - top <= 0) return []
    return [polygon([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }])]
  }
  if (kind === 'band') {
    const band = rubberBand(outlines.flatMap((outline) => polyline(outline, scale)))
    if (band.length < 3) return []
    if (by === 0) return [fitted(polygon(band), scale)]
    return offsetPaths([{ points: band, closed: true }], by, scale, 0).map((points) => fitted(polygon(points), scale))
  }
  const closed = joinArea({ outlines: outlines.filter((outline) => outline.closed), evenOdd: false }, scale)
  const outer = (list: SketchProfile[]): SketchProfile[] => {
    const areas = list.map((profile) => area(sampleProfilePoints(profile, 24)))
    const largest = areas.reduce((best, value) => (Math.abs(value) > Math.abs(best) ? value : best), 0)
    return list.filter((_, i) => Math.sign(areas[i]) === Math.sign(largest))
  }
  const solid = outer(closed)
  if (by === 0) return solid
  const lines = by > 0 ? outlines.filter((outline) => !outline.closed) : []
  const grown = offsetPaths(
    [...solid.map((profile) => ({ points: polyline(profile, scale), closed: true })), ...lines.map((profile) => ({ points: polyline(profile, scale), closed: false }))],
    by, scale, ClipperLib.EndType.etOpenRound,
  )
  return outer(grown.map(polygon)).map((profile) => fitted(profile, scale))
}

/** A line `by` beside an open line: to its left for a positive distance, seen along the line. */
export function parallelLine(line: SketchProfile, by: number, scale = 1): SketchProfile | null {
  const points = polyline(line, scale).filter((p, i, all) => i === 0 || distance(p, all[i - 1]) > 1e-6 * scale)
  if (points.length < 2 || by === 0 || line.closed) return null
  const beside = (at: Point, from: Point, to: Point, side: number): Point => {
    const length = distance(from, to)
    // Y points down, so left of the way forward is this side.
    return { x: at.x + ((to.y - from.y) / length) * side, y: at.y - ((to.x - from.x) / length) * side }
  }
  const [first, second] = points
  const [before, last] = points.slice(-2)
  // The band round the line has clean corners; one of its long sides is the wanted line.
  const bands = offsetPaths([{ points, closed: false }], Math.abs(by), scale, ClipperLib.EndType.etOpenButt)
  const band = bands.reduce<Point[]>((best, item) => (Math.abs(area(item)) > Math.abs(area(best)) ? item : best), [])
  if (band.length < 4) return null
  const nearest = (to: Point): number => band.reduce((best, p, i) => (distance(p, to) < distance(band[best], to) ? i : best), 0)
  const [start, end] = [nearest(beside(first, first, second, by)), nearest(beside(last, before, last, by))]
  const [otherStart, otherEnd] = [nearest(beside(first, first, second, -by)), nearest(beside(last, before, last, -by))]
  const walk = (step: 1 | -1): Point[] | null => {
    const path = [band[start]]
    for (let i = start; i !== end;) {
      i = (i + step + band.length) % band.length
      if (i === otherStart || i === otherEnd) return null
      path.push(band[i])
    }
    return path
  }
  const side = walk(1) ?? walk(-1)
  if (!side || side.length < 2) return null
  const drawn: SketchProfile = { start: side[0], segments: side.slice(1).map((to) => ({ type: 'line', to })), closed: false }
  return fitted(drawn, scale)
}
