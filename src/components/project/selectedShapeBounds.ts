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

import { getProfileBounds } from '../../types/project'
import { resolveFeatureInstance } from '../../store/helpers/resolveFeatures'
import type { ProjectStore } from '../../store/types'
import { getFeatureGeometryBounds } from '../../text'

export interface ShapeBounds { minX: number; minY: number; width: number; height: number }

/** The size of the one closed shape that is selected, for text to fill. */
export function selectedShapeBounds(
  { project, selection }: Pick<ProjectStore, 'project' | 'selection'>,
): ShapeBounds | null {
  const ids = selection.selectedFeatureIds
  const feature = ids.length === 1 ? resolveFeatureInstance(project, ids[0]) : null
  if (!feature || feature.kind === 'text' || !feature.sketch.profile.closed) return null
  const { minX, minY, maxX, maxY } = feature.kind === 'stl'
    ? getProfileBounds(feature.sketch.profile)
    : getFeatureGeometryBounds(feature)
  const round = (value: number) => Number(value.toFixed(4))
  return maxX > minX && maxY > minY
    ? { minX, minY, width: round(maxX - minX), height: round(maxY - minY) }
    : null
}
