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

/** Geometry the chamfer, fluting and inlay generators share. */

import { resolvedProjectFeatures } from '../../../store/helpers/resolveFeatures'
import { expandFeatureGeometry, featureHasClosedGeometry } from '../../../text'
import { isMachinable } from '../../../store/helpers/featureRoles'
import type { Operation, Point, Project, SketchFeature } from '../../../types/project'
import { flattenProfile, normalizeWinding, resolveFeatureZSpan, toClipperPath } from '../geometry'
import { differenceClipperPaths, unionClipperPaths, unionClipperPathsEvenOdd } from '../modelProtection'
import type { ClipperPath, ToolpathMove, ToolpathResult } from '../types'
import type { ToolpathWarning } from '../warningCodes'
import { boundsOf } from '../rotaryModelMotion'

/** Rounding slack for comparing a needed size with the tool or the stock, in project units. */
export const SIZE_SLACK = 1e-6

/** One drawn outline or line; text gives one per letter part. */
export interface SignShape {
  name: string
  operation: SketchFeature['operation']
  points: Point[]
  closed: boolean
  topZ: number
}

export function signShapes(project: Project, operation: Operation): SignShape[] {
  if (operation.target.source !== 'features') return []
  const { featureIds } = operation.target
  const ids = new Set(featureIds)
  const selected = resolvedProjectFeatures(project)
    .filter((feature) => ids.has(feature.id) && isMachinable(feature) && feature.kind !== 'stl')
  if (operation.useSelectionOrder) selected.sort((a, b) => featureIds.indexOf(a.id) - featureIds.indexOf(b.id))
  return selected
    .flatMap((feature) => expandFeatureGeometry(feature))
    .flatMap((feature) => {
      const { points } = flattenProfile(feature.sketch.profile)
      if (points.length < 2) return []
      const closed = featureHasClosedGeometry(feature)
      const last = points[points.length - 1]
      const repeated = closed && points.length > 2 && Math.hypot(last.x - points[0].x, last.y - points[0].y) < SIZE_SLACK
      return [{
        name: feature.name,
        operation: feature.operation,
        points: repeated ? points.slice(0, -1) : points,
        closed,
        topZ: resolveFeatureZSpan(project, feature).max,
      }]
    })
}

/** The area closed shapes cover. A line inside a line is a hole, as in V-carving. */
export function coveredArea(shapes: readonly SignShape[]): ClipperPath[] {
  const paths = (keep: (shape: SignShape) => boolean) => shapes.filter((shape) => shape.closed && keep(shape))
    .map(({ points }) => toClipperPath(normalizeWinding(points, false)))
  const drawn = unionClipperPathsEvenOdd(paths(({ operation }) => operation === 'line'))
  const recessed = differenceClipperPaths(
    unionClipperPaths(paths(({ operation }) => operation === 'subtract')),
    paths(({ operation }) => operation === 'add'),
  )
  return unionClipperPaths([...drawn, ...recessed])
}

export function refusal(operation: Operation, ...warnings: ToolpathWarning[]): ToolpathResult {
  return { operationId: operation.id, moves: [], warnings, bounds: null }
}

export function signCutResult(operation: Operation, moves: ToolpathMove[], warnings: ToolpathWarning[]): ToolpathResult {
  return { operationId: operation.id, moves, warnings, bounds: boundsOf(moves), debugToolpath: operation.debugToolpath === true }
}
