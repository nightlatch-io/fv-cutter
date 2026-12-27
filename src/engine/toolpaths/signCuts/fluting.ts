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

/** Fluting generator: follows lines at a depth that ramps in, and optionally out. */

import { findOperationTool } from '../../../toolPolicy'
import type { FluteRamp, Operation, Point, Project } from '../../../types/project'
import { checkMaxCutDepthWarning, getOperationSafeZ, greedyNearestNeighbor, normalizeToolForProject } from '../geometry'
import { appendClampBlockedWarnings, clampKeepOuts } from '../modelProtection'
import { pushRapidAndPlunge, retractToSafe } from '../pocket'
import { guideFragmentsBlockedBy } from '../regionDomain'
import type { ToolpathMove, ToolpathPoint, ToolpathResult } from '../types'
import { vcarvePassDepths } from '../vcarveMedial/flatAreas'
import type { ToolpathWarning } from '../warningCodes'
import { refusal, signCutResult, signShapes, SIZE_SLACK } from './signShapes'

export const DEFAULT_FLUTE_RAMP_PERCENT = 25
const SMOOTH_RAMP_STEPS = 32

interface FluteShape {
  ramp: FluteRamp
  smooth: boolean
  length: number
  rampLength: number
  depth: number
}

/** Depth at a distance along the line. The smooth ramp is the parabola that Aspire uses. */
function depthAt({ ramp, smooth, length, rampLength, depth }: FluteShape, distance: number): number {
  const fromEnd = ramp === 'start_end' ? Math.min(distance, length - distance) : distance
  const share = rampLength > 0 ? Math.min(1, Math.max(0, fromEnd / rampLength)) : 1
  return depth * (smooth ? share * (2 - share) : share)
}

/** Distance along the start ramp where the flute reaches a depth. */
function distanceAt({ smooth, rampLength, depth }: FluteShape, target: number): number {
  const share = Math.min(1, target / depth)
  return rampLength * (smooth ? 1 - Math.sqrt(1 - share) : share)
}

function measured(points: readonly Point[]): number[] {
  const distances = [0]
  for (let i = 1; i < points.length; i += 1) {
    distances.push(distances[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y))
  }
  return distances
}

/** One pass: the flute down to `level`, skipping the ramp ends that `previous` already finished. */
function flutePass(points: readonly Point[], distances: readonly number[], shape: FluteShape, level: number, previous: number, topZ: number): ToolpathPoint[] {
  const { length, rampLength, ramp, smooth } = shape
  const start = distanceAt(shape, previous)
  const end = ramp === 'start_end' ? length - start : length
  const stops = new Set<number>([start, end, ...distances])
  const reached = distanceAt(shape, level)
  const onRamp = [reached, rampLength, ...(smooth ? Array.from({ length: SMOOTH_RAMP_STEPS }, (_, i) => (rampLength * i) / SMOOTH_RAMP_STEPS) : [])]
  for (const distance of onRamp) {
    stops.add(distance)
    if (ramp === 'start_end') stops.add(length - distance)
  }
  const route: ToolpathPoint[] = []
  let segment = 1
  let last = -Infinity
  for (const distance of [...stops].sort((a, b) => a - b)) {
    if (distance < start || distance > end || distance - last < SIZE_SLACK) continue
    last = distance
    while (segment < distances.length - 1 && distances[segment] < distance) segment += 1
    const a = points[segment - 1]
    const b = points[segment]
    const span = distances[segment] - distances[segment - 1]
    const t = span > 0 ? (distance - distances[segment - 1]) / span : 0
    route.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: topZ - Math.min(level, depthAt(shape, distance)) })
  }
  return route
}

export function generateFlutingToolpath(project: Project, operation: Operation): ToolpathResult {
  const toolRecord = findOperationTool(project, operation)
  if (!toolRecord) return refusal(operation, { code: 'noToolAssigned' })
  const tool = normalizeToolForProject(toolRecord, project)
  if (!(tool.diameter > 0)) return refusal(operation, { code: 'toolDiameterPositive' })
  const depth = operation.carveDepth
  if (!(depth > 0)) return refusal(operation, { code: 'carveDepthPositive' })
  const shapes = signShapes(project, operation)
  if (shapes.length === 0) return refusal(operation, { code: 'signCutNoShapes' })
  if (shapes.some(({ topZ }) => topZ - depth < -SIZE_SLACK)) {
    return refusal(operation, { code: 'signCutTooDeep', params: { depth: depth.toFixed(2) } })
  }

  const warnings: ToolpathWarning[] = []
  const depthWarning = checkMaxCutDepthWarning(tool, depth)
  if (depthWarning) warnings.push(depthWarning)
  const lines = shapes.map(({ points, closed, topZ }) => {
    const route = closed ? [...points, points[0]] : [...points]
    return { points: operation.fluteReverse ? route.reverse() : route, topZ }
  })

  const ramp = operation.fluteRamp ?? 'start_end'
  const percent = ramp === 'full' ? 100 : Math.min(100, Math.max(0, operation.fluteRampPercent ?? DEFAULT_FLUTE_RAMP_PERCENT))
  const rampDistance = ramp === 'full' ? 0 : operation.fluteRampDistance ?? 0
  const levels = vcarvePassDepths(depth, operation.stepdown)
  const safeZ = getOperationSafeZ(project)
  const moves: ToolpathMove[] = []
  let position: ToolpathPoint | null = null
  const ordered = operation.useSelectionOrder ? lines : greedyNearestNeighbor(lines, {
    positionOf: ({ points }) => points[0],
    exitOf: ({ points }) => points[points.length - 1],
    start: { x: 0, y: 0 },
  })
  for (const { points, topZ } of ordered) {
    // A flute cut short by a clamp would ramp in the wrong place, so leave it out whole.
    const blocking = clampKeepOuts(project, { z: topZ - depth, expansion: tool.radius })
      .filter((keepOut) => guideFragmentsBlockedBy([{ points, closed: false }], keepOut.paths))
    if (blocking.length > 0) {
      appendClampBlockedWarnings(warnings, blocking)
      continue
    }
    const distances = measured(points)
    const length = distances[distances.length - 1]
    if (!(length > SIZE_SLACK)) continue
    const longestRamp = ramp === 'start_end' ? length / 2 : length
    const shape: FluteShape = {
      ramp, smooth: operation.fluteRampShape !== 'linear', length, depth,
      rampLength: rampDistance > 0 ? Math.min(rampDistance, longestRamp) : (longestRamp * percent) / 100,
    }
    for (const [index, level] of levels.entries()) {
      const route = flutePass(points, distances, shape, level, levels[index - 1] ?? 0, topZ)
      if (route.length < 2) continue
      position = pushRapidAndPlunge(moves, retractToSafe(moves, position, safeZ), route[0], safeZ)
      for (const to of route.slice(1)) {
        moves.push({ kind: 'cut', from: position, to })
        position = to
      }
    }
  }
  retractToSafe(moves, position, safeZ)
  return signCutResult(operation, moves, warnings)
}
