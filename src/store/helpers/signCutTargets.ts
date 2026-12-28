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

/** Which features the sign and decorative cuts accept. */

import type { OperationKind, SketchFeature } from '../../types/project'
import { featureHasClosedGeometry } from '../../text'
import { isMachinable } from './featureRoles'
import { isVCarveCompatibleFeature } from './vcarveTargets'

export function isSignCutCompatibleFeature(kind: OperationKind, feature: SketchFeature): boolean {
  if (kind === 'inlay') return isVCarveCompatibleFeature(feature)
  if (!isMachinable(feature) || feature.kind === 'stl' || feature.operation === 'model') return false
  return kind !== 'prism' || featureHasClosedGeometry(feature)
}

/** Whether the features together make a target; a missing one never does. */
export function isSignCutTarget(kind: OperationKind, features: ReadonlyArray<SketchFeature | undefined>): boolean {
  if (features.length === 0 || !features.every((feature) => feature !== undefined && isSignCutCompatibleFeature(kind, feature))) return false
  // A moulding needs a rail and an open cross-section.
  return kind !== 'moulding' || (features.length > 1 && features.some((feature) => feature !== undefined && !featureHasClosedGeometry(feature)))
}
