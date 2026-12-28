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

/** Lines, layers and tool travel that the decorative cuts share. */

import type { Point } from '../../../types/project'
import type { ClampKeepOut } from '../modelProtection'
import { pushRapidAndPlunge, retractToSafe } from '../pocket'
import { guideFragmentsBlockedBy } from '../regionDomain'
import type { ToolpathMove, ToolpathPoint } from '../types'
import { vcarvePassDepths } from '../vcarveMedial/flatAreas'
import { SIZE_SLACK } from './signShapes'

/** More lines than this is a mistyped distance, not a design. */
export const MAX_DECORATIVE_LINES = 200_000

export const distanceXY = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y)

export function mix(a: ToolpathPoint, b: ToolpathPoint, t: number): ToolpathPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }
}

export function rotated({ x, y }: Point, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180
  return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) }
}

/** Distance along a line to each of its points. */
export function lengthsAlong(points: readonly Point[]): number[] {
  const lengths = [0]
  for (let i = 1; i < points.length; i += 1) lengths.push(lengths[i - 1] + distanceXY(points[i - 1], points[i]))
  return lengths
}

export function insideArea(area: readonly Point[][], { x, y }: Point): boolean {
  let inside = false
  for (const loop of area) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i, i += 1) {
      const [a, b] = [loop[i], loop[j]]
      if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
  }
  return inside
}

/** The parts of the line from `a` to `b` inside an area, as shares of its length. */
export function sharesInside(area: readonly Point[][], a: Point, b: Point): Array<[number, number]> {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const stops = [0, 1]
  for (const loop of area) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i, i += 1) {
      const [p, q] = [loop[j], loop[i]]
      const sideP = dx * (p.y - a.y) - dy * (p.x - a.x)
      const sideQ = dx * (q.y - a.y) - dy * (q.x - a.x)
      if ((sideP > 0) === (sideQ > 0)) continue
      const s = sideP / (sideP - sideQ)
      const t = ((p.x + (q.x - p.x) * s - a.x) * dx + (p.y + (q.y - p.y) * s - a.y) * dy) / (dx * dx + dy * dy)
      if (t > 0 && t < 1) stops.push(t)
    }
  }
  stops.sort((s, t) => s - t)
  const shares: Array<[number, number]> = []
  for (let i = 1; i < stops.length; i += 1) {
    const [from, to] = [stops[i - 1], stops[i]]
    if (to - from < 1e-9) continue
    const middle = (from + to) / 2
    if (!insideArea(area, { x: a.x + dx * middle, y: a.y + dy * middle })) continue
    const last = shares[shares.length - 1]
    if (last && from - last[1] < 1e-9) last[1] = to
    else shares.push([from, to])
  }
  return shares
}

/** The parts of a route below `ceiling`, none of them deeper than `floor`. */
function routeBetween(route: readonly ToolpathPoint[], ceiling: number, floor: number): ToolpathPoint[][] {
  const parts: ToolpathPoint[][] = []
  let part: ToolpathPoint[] = []
  const add = (point: ToolpathPoint) => {
    const next = { ...point, z: Math.max(floor, point.z) }
    const last = part[part.length - 1]
    if (!last || Math.hypot(distanceXY(last, next), last.z - next.z) > SIZE_SLACK) part.push(next)
  }
  const close = () => {
    if (part.length > 1) parts.push(part)
    part = []
  }
  for (const [index, point] of route.entries()) {
    const before = route[index - 1]
    if (before) {
      const crossings = [ceiling, floor]
        .filter((z) => (before.z - z) * (point.z - z) < 0)
        .map((z) => (before.z - z) / (before.z - point.z)).sort((a, b) => a - b)
      for (const t of crossings) add(mix(before, point, t))
    }
    if (point.z <= ceiling) add(point)
    else close()
  }
  close()
  return parts
}

/** A route split into layers of at most `stepdown`; each layer only cuts what the one above left. */
export function routeLayers(route: readonly ToolpathPoint[], topZ: number, stepdown: number): ToolpathPoint[][] {
  const deepest = topZ - Math.min(...route.map(({ z }) => z))
  let above = 0
  return vcarvePassDepths(deepest, stepdown).flatMap((level) => {
    const parts = routeBetween(route, topZ - above, topZ - level)
    above = level
    return parts
  })
}

/** Records tool travel: rapid moves at the safe height, a plunge into each cut. */
export class CutterPath {
  readonly moves: ToolpathMove[] = []
  position: ToolpathPoint | null = null

  private readonly safeZ: number

  constructor(safeZ: number) {
    this.safeZ = safeZ
  }

  enter(at: ToolpathPoint): void {
    this.position = pushRapidAndPlunge(this.moves, retractToSafe(this.moves, this.position, this.safeZ), at, this.safeZ)
  }

  /** Feeds to a point; straight down counts as a plunge. */
  cutTo(to: ToolpathPoint): void {
    const from = this.position
    if (!from) return this.enter(to)
    if (from.x === to.x && from.y === to.y && from.z === to.z) return
    const down = from.x === to.x && from.y === to.y && to.z < from.z
    this.moves.push({ kind: down ? 'plunge' : 'cut', from, to })
    this.position = to
  }

  route(points: readonly ToolpathPoint[]): void {
    this.enter(points[0])
    for (const point of points.slice(1)) this.cutTo(point)
  }

  /** As `route`, but stays in the cut when the tool already stands on or above the start. */
  continueInto(points: readonly ToolpathPoint[]): void {
    const at = this.position
    if (at && at.z >= points[0].z && distanceXY(at, points[0]) < SIZE_SLACK) points.forEach((point) => this.cutTo(point))
    else this.route(points)
  }

  finish(): ToolpathMove[] {
    this.position = retractToSafe(this.moves, this.position, this.safeZ)
    return this.moves
  }
}

export function clampsInTheWay(keepOuts: readonly ClampKeepOut[], points: readonly Point[]): ClampKeepOut[] {
  return keepOuts.filter((keepOut) => guideFragmentsBlockedBy([{ points: [...points], closed: false }], keepOut.paths))
}
