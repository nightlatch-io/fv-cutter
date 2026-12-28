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
 * Cuts outlines along a mask and keeps their curves. The areas are compared as
 * fine polygons; every edge of the result is then traced back to the line or
 * curve it came from, so a cut shape is made of pieces of the drawn ones.
 */

import ClipperLib from 'clipper-lib'
import type { Point, Segment, SketchProfile } from '../../types/project'

/** Outlines enclosing an area; `evenOdd` says how overlapping ones count. */
export interface OutlineArea {
  outlines: readonly SketchProfile[]
  evenOdd: boolean
}

interface IntPoint { X: number; Y: number }

/** Whole numbers in a point; ten times finer than what counts as the same place. */
const GRID = 2000
/** Points; how far a polygon may run beside its curve. */
const FLATNESS = 0.004
const MAX_STEPS = 200
/** Points; a cut that takes off less than this along an outline is only the two touching. */
const TOUCH = 0.02

type Source = { from: Point; segment: Segment; corners: IntPoint[] }
interface Place { source: number; step: number }

const { Clipper, Paths, PolyTree, PolyType, ClipType, PolyFillType } = ClipperLib
const toGrid = ({ x, y }: Point): IntPoint => ({ X: Math.round(x * GRID), Y: Math.round(y * GRID) })
const keyOf = ({ X, Y }: IntPoint): string => `${X},${Y}`
const fillType = (evenOdd: boolean): number => (evenOdd ? PolyFillType.pftEvenOdd : PolyFillType.pftNonZero)

function onCurve(from: Point, segment: Segment, t: number): Point {
  if (segment.type !== 'bezier') return { x: from.x + (segment.to.x - from.x) * t, y: from.y + (segment.to.y - from.y) * t }
  const { control1, control2, to } = segment
  const u = 1 - t
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return {
    x: a * from.x + b * control1.x + c * control2.x + d * to.x,
    y: a * from.y + b * control1.y + c * control2.y + d * to.y,
  }
}

function stepsOf(from: Point, segment: Segment): number {
  if (segment.type !== 'bezier') return 1
  const { control1, control2, to } = segment
  const bend = Math.max(
    Math.hypot(from.x - 2 * control1.x + control2.x, from.y - 2 * control1.y + control2.y),
    Math.hypot(control1.x - 2 * control2.x + to.x, control1.y - 2 * control2.y + to.y),
  )
  return Math.min(MAX_STEPS, Math.max(2, Math.ceil(Math.sqrt((0.75 * bend) / FLATNESS))))
}

/** The part of a segment between two of its places, in either direction. */
function part(from: Point, segment: Segment, t0: number, t1: number, start: Point, end: Point): Segment {
  if (segment.type !== 'bezier') return { type: 'line', to: end }
  const slope = (t: number): Point => {
    const u = 1 - t
    const { control1, control2, to } = segment
    const d = (a: number, b: number, c: number, e: number): number => 3 * (u * u * (b - a) + 2 * u * t * (c - b) + t * t * (e - c))
    return { x: d(from.x, control1.x, control2.x, to.x), y: d(from.y, control1.y, control2.y, to.y) }
  }
  const [out, into] = [slope(t0), slope(t1)]
  const third = (t1 - t0) / 3
  return {
    type: 'bezier',
    control1: { x: start.x + out.x * third, y: start.y + out.y * third },
    control2: { x: end.x - into.x * third, y: end.y - into.y * third },
    to: end,
  }
}

/** Remembers which segment every polygon edge came from. */
class Origins {
  private readonly sources: Source[] = []
  private readonly places = new Map<string, Place[]>()
  private readonly exact = new Map<string, Point>()

  polygons(outlines: readonly SketchProfile[], closed: boolean): IntPoint[][] {
    return outlines.map((outline) => {
      const path: IntPoint[] = [toGrid(outline.start)]
      let from = outline.start
      const add = (segment: Segment): void => {
        const steps = stepsOf(from, segment)
        const source: Source = { from, segment, corners: [] }
        for (let step = 0; step <= steps; step += 1) {
          const point = toGrid(step === steps ? segment.to : onCurve(from, segment, step / steps))
          source.corners.push(point)
          const key = keyOf(point)
          const places = this.places.get(key)
          if (places) places.push({ source: this.sources.length, step })
          else this.places.set(key, [{ source: this.sources.length, step }])
          if (step > 0) path.push(point)
        }
        this.exact.set(keyOf(source.corners[0]), from)
        this.exact.set(keyOf(source.corners[steps]), segment.to)
        this.sources.push(source)
        from = segment.to
      }
      outline.segments.forEach(add)
      if (closed && (from.x !== outline.start.x || from.y !== outline.start.y)) add({ type: 'line', to: outline.start })
      return path
    })
  }

  private at(point: IntPoint): Point {
    return this.exact.get(keyOf(point)) ?? { x: point.X / GRID, y: point.Y / GRID }
  }

  /** Where on a source's polygon the point is: a step, or in between two. Null when it is not on that edge. */
  private along({ corners }: Source, step: number, point: IntPoint): number | null {
    const [a, b] = [corners[step], corners[step + 1]]
    if (!a || !b) return null
    const [dx, dy] = [b.X - a.X, b.Y - a.Y]
    const length = Math.hypot(dx, dy)
    if (length === 0) return null
    const t = ((point.X - a.X) * dx + (point.Y - a.Y) * dy) / (length * length)
    if (Math.abs((point.X - a.X) * dy - (point.Y - a.Y) * dx) / length > 2 || t < -2 / length || t > 1 + 2 / length) return null
    return step + Math.min(1, Math.max(0, t))
  }

  private origin(p: IntPoint, q: IntPoint): { source: number; from: number; to: number } | null {
    const test = (source: number, step: number): { source: number; from: number; to: number } | null => {
      const from = this.along(this.sources[source], step, p)
      const to = from === null ? null : this.along(this.sources[source], step, q)
      return from === null || to === null || from === to ? null : { source, from, to }
    }
    for (const point of [p, q]) {
      for (const { source, step } of this.places.get(keyOf(point)) ?? []) {
        const found = test(source, step) ?? test(source, step - 1)
        if (found) return found
      }
    }
    // Both ends are new corners, somewhere in the middle of one edge.
    for (let source = 0; source < this.sources.length; source += 1) {
      for (let step = 0; step < this.sources[source].corners.length - 1; step += 1) {
        const found = test(source, step)
        if (found) return found
      }
    }
    return null
  }

  /** A result polygon as an outline made of the segments it follows. */
  outline(path: readonly IntPoint[], closed: boolean): SketchProfile | null {
    interface Run { source: number | null; from: number; to: number; start: IntPoint; end: IntPoint }
    const runs: Run[] = []
    const count = closed ? path.length : path.length - 1
    const joins = (a: Run, b: Run): boolean => a.source !== null && a.source === b.source
      && Math.abs(a.to - b.from) < 1e-3 && Math.sign(a.to - a.from) === Math.sign(b.to - b.from)
    for (let i = 0; i < count; i += 1) {
      const [start, end] = [path[i], path[(i + 1) % path.length]]
      if (start.X === end.X && start.Y === end.Y) continue
      const origin = this.origin(start, end)
      const run: Run = { source: origin?.source ?? null, from: origin?.from ?? 0, to: origin?.to ?? 1, start, end }
      const last = runs[runs.length - 1]
      if (last && joins(last, run)) Object.assign(last, { to: run.to, end })
      else runs.push(run)
    }
    if (closed && runs.length > 2 && joins(runs[runs.length - 1], runs[0])) {
      const last = runs.pop() as Run
      runs[0] = { ...runs[0], from: last.from, start: last.start }
    }
    if (runs.length === 0) return null
    const segments = runs.map((run): Segment => {
      const [start, end] = [this.at(run.start), this.at(run.end)]
      if (run.source === null) return { type: 'line', to: end }
      const { from, segment, corners } = this.sources[run.source]
      const steps = corners.length - 1
      return part(from, segment, run.from / steps, run.to / steps, start, end)
    })
    return { start: this.at(runs[0].start), segments, closed }
  }
}

function extent(paths: readonly IntPoint[][], closed: boolean): { area: number; length: number } {
  return {
    area: closed ? Math.abs(paths.reduce((sum, path) => sum + Clipper.Area(path), 0)) / (GRID * GRID) : 0,
    length: paths.reduce((sum, path) => sum + path.reduce((total, point, i) => {
      const next = path[i + 1] ?? (closed ? path[0] : point)
      return total + Math.hypot(next.X - point.X, next.Y - point.Y)
    }, 0), 0) / GRID,
  }
}

function clipClosed(type: number, subject: IntPoint[][], subjectFill: number, clip: IntPoint[][], clipFill: number): IntPoint[][] {
  const clipper = new Clipper()
  clipper.AddPaths(subject, PolyType.ptSubject, true)
  clipper.AddPaths(clip, PolyType.ptClip, true)
  const solution = new Paths()
  clipper.Execute(type, solution, subjectFill, clipFill)
  return solution
}

/** What of a filled shape lies inside the mask. A shape the mask does not touch comes back as it is. */
export function cutArea(shape: OutlineArea, mask: OutlineArea): readonly SketchProfile[] {
  const origins = new Origins()
  const subject = origins.polygons(shape.outlines, true)
  const clip = origins.polygons(mask.outlines, true)
  const fills = [fillType(shape.evenOdd), fillType(mask.evenOdd)] as const
  const lost = extent(clipClosed(ClipType.ctDifference, subject, fills[0], clip, fills[1]), true)
  if (lost.area <= lost.length * TOUCH) return shape.outlines
  return clipClosed(ClipType.ctIntersection, subject, fills[0], clip, fills[1])
    .filter((path) => {
      const { area, length } = extent([path], true)
      return area > length * TOUCH / 2
    })
    .flatMap((path) => origins.outline(path, true) ?? [])
}

/** What of a drawn line lies inside the mask, as lines that end where the mask does. */
export function cutLine(line: SketchProfile, mask: OutlineArea): readonly SketchProfile[] {
  const origins = new Origins()
  const [subject] = origins.polygons([line], line.closed)
  const clip = origins.polygons(mask.outlines, true)
  const clipper = new Clipper()
  clipper.AddPaths([subject], PolyType.ptSubject, false)
  clipper.AddPaths(clip, PolyType.ptClip, true)
  const tree = new PolyTree()
  clipper.Execute(ClipType.ctIntersection, tree, PolyFillType.pftNonZero, fillType(mask.evenOdd))
  const kept = (tree.Childs?.() ?? tree.m_Childs ?? []).map((node) => node.Contour()).filter((path) => path.length > 1)
  if (extent([subject], false).length - extent(kept, false).length <= TOUCH) return [line]
  // A closed line is cut open where it starts as well; those two ends belong together.
  const start = keyOf(subject[0])
  const first = kept.findIndex((path) => keyOf(path[0]) === start)
  const last = kept.findIndex((path) => keyOf(path[path.length - 1]) === start)
  if (line.closed && first >= 0 && last >= 0 && first !== last) {
    kept[last] = [...kept[last], ...kept[first].slice(1)]
    kept.splice(first, 1)
  }
  return kept.filter((path) => extent([path], false).length > TOUCH).flatMap((path) => origins.outline(path, false) ?? [])
}
