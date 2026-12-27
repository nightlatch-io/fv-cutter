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
 * Chamfer generator: a slope along closed outlines.
 *
 * A V-bit cuts the slope with its flank in one position, stepping down. A ball
 * nose follows the slope in several passes, so its angle is free.
 */

import ClipperLib from 'clipper-lib'
import { findOperationTool } from '../../../toolPolicy'
import type { Operation, Point, Project } from '../../../types/project'
import { checkMaxCutDepthWarning, DEFAULT_CLIPPER_SCALE, fromClipperPath, getOperationSafeZ, greedyNearestNeighbor, normalizeToolForProject, normalizeWinding, toClipperPath } from '../geometry'
import type { ClosedGuideFragment } from '../guideFragments'
import { appendClampBlockedWarnings, clampKeepOutPaths, clampKeepOuts } from '../modelProtection'
import { offsetPaths, pushRapidAndPlunge, retractToSafe } from '../pocket'
import { guideFragmentsBlockedBy, splitGuideFragmentsOutside } from '../regionDomain'
import type { NormalizedTool, ToolpathMove, ToolpathPoint, ToolpathResult } from '../types'
import { vcarvePassDepths } from '../vcarveMedial/flatAreas'
import type { ToolpathWarning } from '../warningCodes'
import { refusal, signCutResult, signShapes, SIZE_SLACK, type SignShape } from './signShapes'

export const DEFAULT_CHAMFER_ANGLE = 45

/** Slope angle from vertical in degrees: half a V-bit's angle, otherwise the operation's own. */
export function chamferAngle(operation: Operation, tool: { type: string; vBitAngle: number | null } | null | undefined): number {
  return tool?.type === 'v_bit' && tool.vBitAngle ? tool.vBitAngle / 2 : operation.chamferAngle ?? DEFAULT_CHAMFER_ANGLE
}

export function chamferDepth(width: number, angle: number): number {
  return width / Math.tan((angle * Math.PI) / 180)
}

interface ChamferPass {
  /** Distance of the tool centre from the drawn line, towards the deep side of the slope. */
  offset: number
  /** Depths of the tool tip below the surface, shallowest first. */
  depths: number[]
}

function chamferPasses(operation: Operation, tool: NormalizedTool, width: number, angle: number): ChamferPass[] {
  // The drawn line is the slope's deep edge unless it marks the top.
  const deepEdge = operation.chamferLineEdge === 'top' ? width : 0
  const depth = chamferDepth(width, angle)
  if (tool.type === 'v_bit') {
    const overcut = Math.max(0, operation.chamferOvercut ?? 0)
    return [{ offset: deepEdge + overcut, depths: vcarvePassDepths(depth + chamferDepth(overcut, angle), operation.stepdown) }]
  }
  const radians = (angle * Math.PI) / 180
  const spacing = Math.max(operation.stepover, 0.01) * tool.diameter
  const count = Math.max(1, Math.ceil(Math.hypot(width, depth) / spacing))
  return Array.from({ length: count + 1 }, (_, index) => {
    const share = index / count
    return {
      offset: deepEdge - width * (1 - share) + tool.radius * Math.cos(radians),
      depths: [depth * share + tool.radius * (1 - Math.sin(radians))],
    }
  })
}

function contains(outline: readonly Point[], { x, y }: Point): boolean {
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const a = outline[i]
    const b = outline[j]
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Whether the slope falls inside the outline: on the material of a part, around the edge of a hole. */
function slopesInside(operation: Operation, shape: SignShape, shapes: readonly SignShape[]): boolean {
  if (operation.chamferSide === 'inside') return true
  if (operation.chamferSide === 'outside') return false
  if (shape.operation !== 'line') return shape.operation !== 'subtract'
  const around = shapes.filter((other) => other !== shape && other.operation === 'line' && contains(other.points, shape.points[0]))
  return around.length % 2 === 0
}

export function generateChamferToolpath(project: Project, operation: Operation): ToolpathResult {
  const toolRecord = findOperationTool(project, operation)
  if (!toolRecord) return refusal(operation, { code: 'noToolAssigned' })
  const tool = normalizeToolForProject(toolRecord, project)
  if (!(tool.diameter > 0)) return refusal(operation, { code: 'toolDiameterPositive' })
  if (tool.type === 'v_bit' && !(tool.vBitAngle && tool.vBitAngle > 0 && tool.vBitAngle < 180)) return refusal(operation, { code: 'vBitAngleRange' })
  const width = operation.chamferWidth ?? 0
  const angle = chamferAngle(operation, tool)
  if (!(width > 0) || !(angle > 0 && angle < 90)) return refusal(operation, { code: 'chamferSizeInvalid' })

  const shapes = signShapes(project, operation).filter(({ closed }) => closed)
  if (shapes.length === 0) return refusal(operation, { code: 'signCutNoShapes' })
  const passes = chamferPasses(operation, tool, width, angle)
  const deepest = Math.max(...passes.flatMap(({ depths }) => depths))
  if (tool.type === 'v_bit' && deepest * Math.tan((angle * Math.PI) / 180) > tool.radius + SIZE_SLACK) {
    return refusal(operation, { code: 'signCutToolTooSmall', params: { diameter: (2 * deepest * Math.tan((angle * Math.PI) / 180)).toFixed(2) } })
  }
  if (shapes.some(({ topZ }) => topZ - deepest < -SIZE_SLACK)) {
    return refusal(operation, { code: 'signCutTooDeep', params: { depth: deepest.toFixed(2) } })
  }

  const warnings: ToolpathWarning[] = []
  const depthWarning = checkMaxCutDepthWarning(tool, deepest)
  if (depthWarning) warnings.push(depthWarning)

  const cuts = shapes.flatMap((shape) => {
    const inside = slopesInside(operation, shape, shapes)
    // The deep side is away from the slope when the line is its bottom edge.
    const outward = inside === (operation.chamferLineEdge === 'top') ? -1 : 1
    const outline = [toClipperPath(normalizeWinding(shape.points, false))]
    const loops = passes.flatMap(({ offset, depths }) => {
      const moved = Math.abs(offset) * DEFAULT_CLIPPER_SCALE < 1
        ? outline
        : offsetPaths(outline, outward * offset * DEFAULT_CLIPPER_SCALE, project.meta.units, ClipperLib.JoinType.jtRound)
      return moved.map((path) => ({ points: fromClipperPath(path), depths, topZ: shape.topZ }))
    }).filter(({ points }) => points.length >= 3)
    if (loops.length === 0) warnings.push({ code: 'chamferNoRoom', params: { name: shape.name } })
    return loops.length > 0 ? [loops] : []
  })

  const safeZ = getOperationSafeZ(project)
  const moves: ToolpathMove[] = []
  let position: ToolpathPoint | null = null
  for (const loops of greedyNearestNeighbor(cuts, { positionOf: ([first]) => first.points[0], start: { x: 0, y: 0 } })) {
    for (const { points, depths, topZ } of loops) {
      const directed = operation.cutDirection === 'climb' ? [...points].reverse() : points
      const z = topZ - depths[depths.length - 1]
      const whole: ClosedGuideFragment[] = [{ points: directed, closed: true }]
      appendClampBlockedWarnings(warnings, clampKeepOuts(project, { z, expansion: tool.radius })
        .filter((keepOut) => guideFragmentsBlockedBy(whole, keepOut.paths)))
      for (const guide of splitGuideFragmentsOutside(whole, clampKeepOutPaths(project, { z, expansion: tool.radius }))) {
        const route = guide.closed ? [...guide.points, guide.points[0]] : guide.points
        for (const depth of depths) {
          const entry: ToolpathPoint = { ...route[0], z: topZ - depth }
          if (position && guide.closed && position.x === entry.x && position.y === entry.y && position.z > entry.z) {
            moves.push({ kind: 'plunge', from: position, to: entry })
            position = entry
          } else {
            position = pushRapidAndPlunge(moves, retractToSafe(moves, position, safeZ), entry, safeZ)
          }
          for (const point of route.slice(1)) {
            const to: ToolpathPoint = { x: point.x, y: point.y, z: entry.z }
            if (to.x === position.x && to.y === position.y) continue
            moves.push({ kind: 'cut', from: position, to })
            position = to
          }
        }
      }
    }
  }
  retractToSafe(moves, position, safeZ)
  return signCutResult(operation, moves, warnings)
}
