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

import type { Operation, OperationKind, Project } from '../../types/project'
import { operationFace } from '../setupTargets'
import { getOperationClearance, modelClearanceTopZ } from './geometry'

const isSurfaceCut = (kind: OperationKind): boolean => kind === 'rough_surface' || kind === 'finish_surface'

export function takesSelectedShapesOnly(kind: OperationKind): boolean {
  return kind === 'pocket' || kind === 'edge_route_inside' || kind === 'edge_route_outside' || isSurfaceCut(kind)
}

/**
 * The project as an operation with `selectedShapesOnly` sees it. Pockets that are
 * not targets go, because they pull the cut down to their depth. A flat cut also
 * loses the 3D models, which would hold the cutter out of their footprint, but
 * keeps added shapes, so islands and parts stand. A 3D cut loses the added shapes
 * instead: it would leave out their whole footprint, even where the model is
 * higher. Travel always clears the models.
 */
export function selectedShapesProject(project: Project, operation: Operation): { project: Project; modelRise: number } {
  const unchanged = { project, modelRise: 0 }
  if (!operation.selectedShapesOnly || !takesSelectedShapesOnly(operation.kind) || operation.target.source !== 'features') return unchanged
  const face = operationFace(project, operation)
  if (face !== 'top' && face !== 'bottom') return unchanged
  const ignored = isSurfaceCut(operation.kind) ? 'add' : 'model'
  const targets = new Set(operation.target.featureIds)
  const features = project.features.filter((feature) => {
    const role = project.featureDefinitions[feature.definitionId]?.operation
    return targets.has(feature.id) || (role !== ignored && role !== 'subtract')
  })
  if (features.length === project.features.length) return unchanged
  const reduced = { ...project, features }
  const bottom = face === 'bottom'
  const modelRise = modelClearanceTopZ(project, bottom) - modelClearanceTopZ(reduced, bottom)
  return {
    project: { ...reduced, meta: { ...project.meta, operationClearanceZ: getOperationClearance(project) + modelRise } },
    modelRise,
  }
}
