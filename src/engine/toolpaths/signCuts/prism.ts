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
 * Prism generator: a V-bit runs along the outline, so its flank leaves a slope
 * that rises from every edge to a ridge in the middle.
 */

import ClipperLib from 'clipper-lib'
import { findOperationTool } from '../../../toolPolicy'
import type { Operation, Point, Project } from '../../../types/project'
import { applyContourDirection, checkMaxCutDepthWarning, DEFAULT_CLIPPER_SCALE, fromClipperPath, getOperationSafeZ, greedyNearestNeighbor, normalizeToolForProject, toClipperPath } from '../geometry'
import { appendClampBlockedWarnings, clampKeepOutPaths, clampKeepOuts } from '../modelProtection'
import { executeDifference, offsetPaths, polyTreeToRegions, startLoopNearest } from '../pocket'
import { guideFragmentsBlockedBy, splitGuideFragmentsOutside } from '../regionDomain'
import type { ClipperPath, ToolpathResult } from '../types'
import type { ToolpathWarning } from '../warningCodes'
import { chamferPasses } from './chamfer'
import { coveredArea, refusal, signCutResult, signShapes, SIZE_SLACK } from './signShapes'
import { CutterPath, distanceXY } from './strokes'

const inset = (area: ClipperPath[], distance: number, project: Project): ClipperPath[] => (
  distance * DEFAULT_CLIPPER_SCALE < 1 ? area : offsetPaths(area, -distance * DEFAULT_CLIPPER_SCALE, project.meta.units, ClipperLib.JoinType.jtRound)
)

/** The depth at which the slopes meet at the widest place, or null when the target or V-bit is missing. */
export function fullPrismDepth(project: Project, operation: Operation): number | null {
  const tool = findOperationTool(project, operation)
  const area = coveredArea(signShapes(project, operation))
  if (tool?.type !== 'v_bit' || !tool.vBitAngle || area.length === 0) return null
  const points = area.flat()
  let low = 0
  let high = (Math.max(...points.map(({ X }) => X)) - Math.min(...points.map(({ X }) => X))) / DEFAULT_CLIPPER_SCALE
  for (let i = 0; i < 40 && high - low > SIZE_SLACK; i += 1) {
    const middle = (low + high) / 2
    if (inset(area, middle, project).length > 0) low = middle
    else high = middle
  }
  return high / Math.tan((tool.vBitAngle * Math.PI) / 360)
}

export function generatePrismToolpath(project: Project, operation: Operation): ToolpathResult {
  const toolRecord = findOperationTool(project, operation)
  if (!toolRecord) return refusal(operation, { code: 'noToolAssigned' })
  const tool = normalizeToolForProject(toolRecord, project)
  if (tool.type !== 'v_bit') return refusal(operation, { code: 'prismNeedsVBit' })
  if (!(tool.diameter > 0)) return refusal(operation, { code: 'toolDiameterPositive' })
  if (!(tool.vBitAngle && tool.vBitAngle > 0 && tool.vBitAngle < 180)) return refusal(operation, { code: 'vBitAngleRange' })
  const depth = operation.carveDepth
  if (!(depth > 0)) return refusal(operation, { code: 'carveDepthPositive' })
  const shapes = signShapes(project, operation).filter(({ closed }) => closed)
  if (shapes.length === 0) return refusal(operation, { code: 'signCutNoShapes' })
  if (shapes.some(({ topZ }) => topZ - depth < -SIZE_SLACK)) {
    return refusal(operation, { code: 'signCutTooDeep', params: { depth: depth.toFixed(2) } })
  }
  const warnings: ToolpathWarning[] = []
  const depthWarning = checkMaxCutDepthWarning(tool, depth)
  if (depthWarning) warnings.push(depthWarning)

  const halfAngle = tool.vBitAngle / 2
  const passes = chamferPasses({ stepdown: operation.stepdown, stepover: operation.stepover }, tool, depth * Math.tan((halfAngle * Math.PI) / 180), halfAngle)
  const path = new CutterPath(getOperationSafeZ(project))
  const areas = [...new Set(shapes.map((shape) => shape.topZ))].flatMap((topZ) => (
    polyTreeToRegions(executeDifference(coveredArea(shapes.filter((shape) => shape.topZ === topZ)), []), [], [])
      .map(({ outer, islands }) => ({ topZ, outer, loops: [outer, ...islands].map((points) => toClipperPath(points)) }))
  ))
  const firstShape = (outer: readonly Point[]) => shapes.findIndex(({ points }) => outer.some((point) => distanceXY(point, points[0]) < 1e-3))
  const ordered = operation.useSelectionOrder
    ? [...areas].sort((a, b) => firstShape(a.outer) - firstShape(b.outer))
    : greedyNearestNeighbor(areas, { positionOf: ({ outer }) => outer[0], start: { x: 0, y: 0 } })
  for (const { topZ, loops } of ordered) {
    for (const { offset, depths } of passes) {
      for (const passDepth of depths) {
        const z = topZ - passDepth
        const whole = applyContourDirection(inset(loops, -offset, project).map((loop) => fromClipperPath(loop)), operation.cutDirection)
          .filter((points) => points.length >= 3).map((points) => ({ points, closed: true }))
        const options = { z, expansion: tool.radius }
        appendClampBlockedWarnings(warnings, clampKeepOuts(project, options).filter((keepOut) => guideFragmentsBlockedBy(whole, keepOut.paths)))
        const guides = greedyNearestNeighbor(splitGuideFragmentsOutside(whole, clampKeepOutPaths(project, options)), {
          positionOf: ({ points }) => points[0], start: path.position ?? { x: 0, y: 0 },
        })
        for (const guide of guides) {
          const points = guide.closed ? startLoopNearest(guide.points, path.position) : guide.points
          path.continueInto((guide.closed ? [...points, points[0]] : points).map(({ x, y }) => ({ x, y, z })))
        }
      }
    }
  }
  return signCutResult(operation, path.finish(), warnings)
}
