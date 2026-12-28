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

/** Quick engrave generator: shapes followed or filled with fine lines at one depth. */

import { findOperationTool } from '../../../toolPolicy'
import type { Operation, Point, Project, QuickEngraveSettings } from '../../../types/project'
import { appendAll } from '../appendAll'
import { applyContourDirection, checkMaxCutDepthWarning, DEFAULT_CLIPPER_SCALE, fromClipperPath, getOperationSafeZ, greedyNearestNeighbor, normalizeToolForProject } from '../geometry'
import { appendClampBlockedWarnings, clampKeepOutPaths, clampKeepOuts } from '../modelProtection'
import { offsetPaths, startLoopNearest } from '../pocket'
import { guideFragmentsBlockedBy, splitGuideFragmentsOutside } from '../regionDomain'
import type { ClosedGuideFragment } from '../guideFragments'
import type { ClipperPath, ToolpathResult } from '../types'
import type { ToolpathWarning } from '../warningCodes'
import { coveredArea, refusal, signCutResult, signShapes, SIZE_SLACK, type SignShape } from './signShapes'
import { CutterPath, distanceXY, insideArea, MAX_DECORATIVE_LINES, rotated, sharesInside } from './strokes'

/** How far the short move between two fill lines may stray over the outline, as a share of the spacing. */
const LINK_STRAY = 0.05
const LINK_SAMPLES = 8

/** Depth the tool marks: a sprung tool is pressed further down than its line is deep. */
export function engravedDepth(operation: Operation, tool: { vBitAngle: number | null } | null | undefined): number {
  const { engrave, carveDepth } = operation
  if (!engrave?.spring || !(engrave.lineWidth > 0) || !tool?.vBitAngle) return carveDepth
  return Math.min(carveDepth, engrave.lineWidth / 2 / Math.tan((tool.vBitAngle * Math.PI) / 360))
}

/** Lines across the area, joined into one zigzag wherever the ends of two rows lie next to each other. */
function fillLines(area: Point[][], spacing: number, angle: number): Point[][] | null {
  const level = area.map((loop) => loop.map((point) => rotated(point, -angle)))
  const points = level.flat()
  if (points.length === 0) return []
  const [minX, maxX, minY, maxY] = points.reduce(([x0, x1, y0, y1], { x, y }) => (
    [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)]
  ), [Infinity, -Infinity, Infinity, -Infinity])
  const rows = Math.max(1, Math.floor((maxY - minY) / spacing))
  if (rows > MAX_DECORATIVE_LINES) return null
  const margin = (maxY - minY - (rows - 1) * spacing) / 2
  const nearEdge = ({ x, y }: Point) => level.some((loop) => loop.some((b, index) => {
    const a = loop[(index + loop.length - 1) % loop.length]
    const [dx, dy] = [b.x - a.x, b.y - a.y]
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(x - a.x - dx * t, y - a.y - dy * t) <= spacing * LINK_STRAY
  }))
  const linked = (a: Point, b: Point) => distanceXY(a, b) < 4 * spacing && Array.from({ length: LINK_SAMPLES }, (_, i) => (i + 1) / (LINK_SAMPLES + 1))
    .map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }))
    .every((point) => insideArea(level, point) || nearEdge(point))

  const done: Point[][] = []
  let open: Point[][] = []
  for (let row = 0; row < rows; row += 1) {
    const y = minY + margin + row * spacing
    const [a, b] = [{ x: minX - spacing, y }, { x: maxX + spacing, y }]
    const width = b.x - a.x
    const next: Point[][] = []
    for (const [start, end] of sharesInside(level, a, b)) {
      const ends = [{ x: a.x + width * start, y }, { x: a.x + width * end, y }]
      const line = open.find((candidate) => {
        const last = candidate[candidate.length - 1]
        return ends.some((point) => linked(last, point))
      })
      if (line) {
        const last = line[line.length - 1]
        const forward = distanceXY(last, ends[0]) <= distanceXY(last, ends[1])
        appendAll(line, forward ? ends : ends.reverse())
        open = open.filter((other) => other !== line)
        next.push(line)
      } else next.push(row % 2 === 1 ? ends.reverse() : ends)
    }
    appendAll(done, open)
    open = next
  }
  return [...done, ...open].map((line) => line.map((point) => rotated(point, angle)))
}

/** Rings from the outline to the middle, outermost first. */
function fillRings(area: ClipperPath[], spacing: number, project: Project): Point[][][] | null {
  const rings: Point[][][] = []
  let count = 0
  for (let step = 0; ; step += 1) {
    const paths = step === 0 ? area : offsetPaths(area, -step * spacing * DEFAULT_CLIPPER_SCALE, project.meta.units)
    if (paths.length === 0) return rings
    count += paths.length
    if (count > MAX_DECORATIVE_LINES) return null
    rings.push(paths.map((path) => fromClipperPath(path)))
  }
}

/** The lines to cut, in groups that follow each other. */
function engraveLines(project: Project, operation: Operation, settings: QuickEngraveSettings, shapes: SignShape[]): ClosedGuideFragment[][] | null {
  const loops = (paths: ClipperPath[]) => applyContourDirection(paths.map((path) => fromClipperPath(path)), operation.cutDirection)
    .map((points): ClosedGuideFragment => ({ points, closed: true }))
  if (settings.strategy === 'outline') {
    return [shapes.map(({ points, closed }) => ({
      points: closed ? applyContourDirection([points], operation.cutDirection)[0] : points, closed,
    }))]
  }
  const area = coveredArea(shapes)
  if (settings.strategy === 'offset') {
    const rings = fillRings(area, settings.spacing, project)
    return rings && [rings.flatMap((ring) => applyContourDirection(ring, operation.cutDirection).map((points) => ({ points, closed: true })))]
  }
  const contours = area.map((path) => fromClipperPath(path))
  const fill: ClosedGuideFragment[][] = []
  for (const angle of settings.strategy === 'crosshatch' ? [settings.angle, settings.angle + 90] : [settings.angle]) {
    const lines = fillLines(contours, settings.spacing, angle)
    if (!lines) return null
    fill.push(lines.map((points) => ({ points, closed: false })))
  }
  if (settings.outlinePass === 'first') return [loops(area), ...fill]
  return settings.outlinePass === 'last' ? [...fill, loops(area)] : fill
}

export function generateQuickEngraveToolpath(project: Project, operation: Operation): ToolpathResult {
  const toolRecord = findOperationTool(project, operation)
  if (!toolRecord) return refusal(operation, { code: 'noToolAssigned' })
  const tool = normalizeToolForProject(toolRecord, project)
  if (!(tool.diameter > 0)) return refusal(operation, { code: 'toolDiameterPositive' })
  const depth = operation.carveDepth
  if (!(depth > 0)) return refusal(operation, { code: 'carveDepthPositive' })
  const settings = operation.engrave
  const fills = settings !== undefined && settings.strategy !== 'outline'
  if (!settings || (fills && !(settings.spacing > 0))) return refusal(operation, { code: 'engraveSpacingInvalid' })
  const shapes = signShapes(project, operation).filter(({ closed }) => closed || !fills)
  if (shapes.length === 0) return refusal(operation, { code: 'signCutNoShapes' })
  if (shapes.some(({ topZ }) => topZ - engravedDepth(operation, tool) < -SIZE_SLACK)) {
    return refusal(operation, { code: 'signCutTooDeep', params: { depth: depth.toFixed(2) } })
  }
  const warnings: ToolpathWarning[] = []
  const depthWarning = checkMaxCutDepthWarning(tool, depth)
  if (depthWarning) warnings.push(depthWarning)

  const path = new CutterPath(getOperationSafeZ(project))
  const passes = Math.max(1, Math.round(settings.passes))
  const tops = [...new Set(shapes.map(({ topZ }) => topZ))]
  for (const topZ of tops) {
    const lines = engraveLines(project, operation, settings, shapes.filter((shape) => shape.topZ === topZ))
    if (!lines) return refusal(operation, { code: 'signCutTooFine' })
    const options = { z: topZ - depth, expansion: tool.radius }
    const all = lines.flat()
    appendClampBlockedWarnings(warnings, clampKeepOuts(project, options).filter((keepOut) => guideFragmentsBlockedBy(all, keepOut.paths)))
    const keepOut = clampKeepOutPaths(project, options)
    const groups = lines.map((group) => splitGuideFragmentsOutside(group, keepOut))
    for (let pass = 1; pass <= passes; pass += 1) {
      const z = topZ - (settings.spring ? depth : (depth * pass) / passes)
      for (const group of groups) {
        const ordered = operation.useSelectionOrder ? group : greedyNearestNeighbor(group, {
          positionOf: ({ points }) => points[0],
          exitOf: ({ points, closed }) => (closed ? points[0] : points[points.length - 1]),
          start: path.position ?? { x: 0, y: 0 },
        })
        for (const { points, closed } of ordered) {
          const loop = closed ? startLoopNearest(points, path.position) : points
          path.continueInto((closed ? [...loop, loop[0]] : loop).map(({ x, y }) => ({ x, y, z })))
        }
      }
    }
  }
  return signCutResult(operation, path.finish(), warnings)
}
