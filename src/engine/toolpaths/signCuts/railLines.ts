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

/** Lines beside a rail: each is the set of points one distance away from it, on one side. */

import ClipperLib from 'clipper-lib'
import type { Point, Project } from '../../../types/project'
import { DEFAULT_CLIPPER_SCALE, fromClipperPath, normalizeWinding, toClipperPath } from '../geometry'
import { unionClipperPaths } from '../modelProtection'
import { offsetPaths } from '../pocket'
import type { ClipperPath } from '../types'
import { SIZE_SLACK } from './signShapes'
import { distanceXY } from './strokes'

const ARC_STEP = Math.PI / 36
/** A corner sharper than this is rolled around even when corners are to stay sharp. */
const SHARPEST_MITRE = 0.2

export interface Rail {
  points: Point[]
  closed: boolean
}

/** Points in order without repeats. */
export function cleanRail({ points, closed }: Rail): Rail {
  const kept = points.filter((point, index) => index === 0 || distanceXY(point, points[index - 1]) > SIZE_SLACK)
  if (closed && kept.length > 2 && distanceXY(kept[0], kept[kept.length - 1]) <= SIZE_SLACK) kept.pop()
  return { points: kept, closed }
}

function nearestOnLine(line: readonly Point[], { x, y }: Point): { distance: number; along: number } {
  let best = { distance: Infinity, along: 0 }
  for (let i = 1; i < line.length; i += 1) {
    const [a, b] = [line[i - 1], line[i]]
    const [dx, dy] = [b.x - a.x, b.y - a.y]
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)))
    const distance = Math.hypot(x - a.x - dx * t, y - a.y - dy * t)
    if (distance < best.distance) best = { distance, along: i - 1 + t }
  }
  return best
}

/** The strip between an open rail and the line `distance` to its right as drawn. */
function strip(points: readonly Point[], distance: number, sharp: boolean): ClipperPath[] {
  const pieces: Point[][] = []
  const angles = points.slice(1).map((point, index) => Math.atan2(point.y - points[index].y, point.x - points[index].x))
  // Project y points down the screen, so the right-hand side is a quarter turn further on.
  const beside = (at: Point, angle: number, reach = distance): Point => ({ x: at.x - Math.sin(angle) * reach, y: at.y + Math.cos(angle) * reach })
  for (const [index, angle] of angles.entries()) {
    const [a, b] = [points[index], points[index + 1]]
    pieces.push([a, b, beside(b, angle), beside(a, angle)])
    if (index === 0) continue
    const before = angles[index - 1]
    const turn = Math.atan2(Math.sin(angle - before), Math.cos(angle - before))
    if (turn >= -1e-9) continue
    const reach = Math.cos(turn / 2)
    if (sharp && reach > SHARPEST_MITRE) {
      pieces.push([a, beside(a, before), beside(a, before + turn / 2, distance / reach), beside(a, angle)])
    } else {
      const steps = Math.ceil(-turn / ARC_STEP)
      pieces.push([a, ...Array.from({ length: steps + 1 }, (_, step) => beside(a, before + (turn * step) / steps))])
    }
  }
  return unionClipperPaths(pieces.map((piece) => toClipperPath(normalizeWinding(piece, false))))
}

/**
 * The lines `distance` away from a rail: outside a closed one, to the right of
 * an open one, and on the other side below zero. They run the way the rail does.
 */
export function linesBeside(rail: Rail, distance: number, sharp: boolean, project: Project): Rail[] {
  const { points, closed } = rail
  if (points.length < (closed ? 3 : 2)) return []
  if (Math.abs(distance) * DEFAULT_CLIPPER_SCALE < 1) return [rail]
  if (closed) {
    const outline = normalizeWinding(points, false)
    const paths = offsetPaths([toClipperPath(outline)], distance * DEFAULT_CLIPPER_SCALE, project.meta.units,
      sharp ? ClipperLib.JoinType.jtMiter : ClipperLib.JoinType.jtRound)
    const outer = paths.map((path) => fromClipperPath(path))
    const sameWay = outline[0].x === points[0].x && outline[1].x === points[1].x && outline[1].y === points[1].y
    return outer.filter((loop) => loop.length >= 3).map((loop) => ({ points: sameWay ? loop : [...loop].reverse(), closed: true }))
  }
  if (distance < 0) {
    const other = linesBeside({ points: [...points].reverse(), closed }, -distance, sharp, project)
    return other.map((line) => ({ points: [...line.points].reverse(), closed: line.closed })).reverse()
  }
  const lines: Rail[] = []
  for (const path of strip(points, distance, sharp)) {
    const loop = fromClipperPath(path)
    if (loop.length < 3) continue
    // The far side of the strip: the edges that keep the full distance.
    const far = loop.map((point, index) => {
      const next = loop[(index + 1) % loop.length]
      return nearestOnLine(points, { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }).distance >= distance * 0.995 - SIZE_SLACK * 10
    })
    const start = far.findIndex((isFar, index) => isFar && !far[(index + far.length - 1) % far.length])
    if (start < 0) {
      if (far[0]) lines.push({ points: loop, closed: true })
      continue
    }
    let line: Point[] = []
    for (let step = 0; step <= loop.length; step += 1) {
      const index = (start + step) % loop.length
      if (step < loop.length && far[index]) {
        if (line.length === 0) line.push(loop[index])
        line.push(loop[(index + 1) % loop.length])
      } else if (line.length > 0) {
        const forward = nearestOnLine(points, line[0]).along <= nearestOnLine(points, line[line.length - 1]).along
        lines.push({ points: forward ? line : line.reverse(), closed: false })
        line = []
      }
    }
  }
  return lines.sort((a, b) => nearestOnLine(points, a.points[0]).along - nearestOnLine(points, b.points[0]).along)
}
