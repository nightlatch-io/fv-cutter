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

/** Lowers a finished flat cut onto the 3D model, so its depths count from the model's surface. */

import { findOperationTool } from '../../../toolPolicy'
import { resolvedProjectFeatures } from '../../../store/helpers/resolveFeatures'
import type { Operation, Project } from '../../../types/project'
import { resolveFinishModelSurface } from '../finishModelSurface'
import { chooseHeightMapCellSize, getCachedHeightMap, smoothToolTipZAt, type FinishSurfaceParallelCacheHost } from '../finishSurfaceParallel'
import { normalizeToolForProject } from '../geometry'
import { boundsOf } from '../rotaryModelMotion'
import type { ToolpathMove, ToolpathPoint, ToolpathResult } from '../types'
import type { ToolpathWarning } from '../warningCodes'
import { SIZE_SLACK } from './signShapes'

export function projectOntoModel(project: Project, operation: Operation, result: ToolpathResult): ToolpathResult {
  if (operation.projectOntoModel !== true || result.moves.length === 0) return result
  const toolRecord = findOperationTool(project, operation)
  const models = resolvedProjectFeatures(project).filter((feature) => (
    feature.operation === 'model' && feature.kind === 'stl' && feature.visible
  ))
  const surface = models.length > 0 ? resolveFinishModelSurface(project, models) : null
  if (!toolRecord || !surface) return { ...result, moves: [], bounds: null, warnings: [...result.warnings, { code: 'projectionNeedsModel' }] }

  const tool = normalizeToolForProject(toolRecord, project)
  const { positions, index } = surface.mesh
  const bbox = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
  let base = Infinity
  for (let i = 0; i < positions.length; i += 3) {
    bbox.minX = Math.min(bbox.minX, positions[i])
    bbox.maxX = Math.max(bbox.maxX, positions[i])
    bbox.minY = Math.min(bbox.minY, positions[i + 1])
    bbox.maxY = Math.max(bbox.maxY, positions[i + 1])
    base = Math.min(base, positions[i + 2])
  }
  const warnings: ToolpathWarning[] = [...result.warnings]
  const cellSize = chooseHeightMapCellSize(bbox, tool.radius / 6, warnings)
  const heightMap = getCachedHeightMap(surface.mesh as FinishSurfaceParallelCacheHost, positions, index, bbox, cellSize)
  const top = project.stock.thickness

  /** Travel above the stock stays where it is. */
  const lowered = (point: ToolpathPoint): ToolpathPoint => {
    if (point.z > top + SIZE_SLACK) return point
    const contact = smoothToolTipZAt(point.x, point.y, heightMap, tool)
    // Beside the model the surface is the plane it stands on.
    const surfaceZ = Math.min(top, Number.isFinite(contact) ? Math.max(contact, base) : base)
    return { ...point, z: Math.max(0, point.z - (top - surfaceZ)) }
  }
  const moves: ToolpathMove[] = []
  let position: ToolpathPoint | null = null
  for (const move of result.moves) {
    const { from, to } = move
    const flat = Math.min(from.z, to.z) <= top + SIZE_SLACK ? Math.hypot(to.x - from.x, to.y - from.y) : 0
    const count = Math.max(1, Math.ceil(flat / (2 * cellSize)))
    position ??= lowered(from)
    for (let i = 1; i <= count; i += 1) {
      const t = i / count
      const next = lowered(i === count ? to : {
        ...to, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t,
      })
      moves.push({ ...move, from: position, to: next })
      position = next
    }
  }
  return { ...result, moves, warnings, bounds: boundsOf(moves) }
}
